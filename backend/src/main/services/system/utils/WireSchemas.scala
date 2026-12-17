package services.system.utils

import io.circe.Json
import io.circe.syntax.*
import scala.collection.mutable
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}
import sttp.tapir.SchemaType.*

/** One registry per export, preserving local validators and rejecting conflicting definitions. */
private[system] final class WireSchemas(referenceRoot: String):
  private val definitions = mutable.Map.empty[String, Json]

  private[system] def components: Json = Json.obj(definitions.toList.sortBy(_._1)*)

  private[system] def reference(name: String): Json =
    Json.obj("$ref" -> (referenceRoot + name).asJson)

  private def scalar[T](value: T): Json = value match
    case i: Int => Json.fromInt(i)
    case l: Long => Json.fromLong(l)
    case d: Double if d.isFinite => Json.fromDoubleOrNull(d)
    case b: Boolean => Json.fromBoolean(b)
    case s: String => Json.fromString(s)
    case e: scala.reflect.Enum => Json.fromString(e.toString)
    case _ => throw IllegalArgumentException("Unrepresentable Tapir scalar " + value.getClass.getName)

  private def enumeration[T](validator: Validator.Enumeration[T]): Json =
    val values = validator.possibleValues.map { value =>
      validator.encode.flatMap(encode => encode(value)) match
        case Some(raw) => scalar(raw)
        case None => scalar(value)
    }
    require(values.nonEmpty && values.distinct.size == values.size, "Invalid enum")
    if values.size == 1 then Json.obj("const" -> values.head)
    else Json.obj("enum" -> values.asJson)

  private def constraints(validator: Validator[?]): Json = validator match
    case all: Validator.All[?] =>
      all.validators.foldLeft(Json.obj())((acc, v) => acc.deepMerge(constraints(v)))
    case mapped: Validator.Mapped[?, ?] => constraints(mapped.wrapped)
    case min: Validator.Min[?] =>
      Json.obj((if min.exclusive then "exclusiveMinimum" else "minimum") -> scalar(min.value))
    case max: Validator.Max[?] =>
      Json.obj((if max.exclusive then "exclusiveMaximum" else "maximum") -> scalar(max.value))
    case min: Validator.MinSize[?, ?] => Json.obj("minItems" -> min.value.asJson)
    case max: Validator.MaxSize[?, ?] => Json.obj("maxItems" -> max.value.asJson)
    case pattern: Validator.Pattern[?] => Json.obj("pattern" -> pattern.value.asJson)
    case e: Validator.Enumeration[?] => enumeration(e)
    case other => throw IllegalArgumentException("Unhandled Tapir validator " + other.getClass.getSimpleName)

  private def annotations(s: Schema[?]): Json =
    Json.obj(
      "format" -> s.format.asJson,
      "x-service" -> s.attribute(JsonConventions.serviceKey).asJson,
      "x-brand" -> s.attribute(JsonConventions.brandKey).asJson,
      "x-utf16-min" -> s.attribute(JsonConventions.utf16Min).asJson,
      "x-utf16-max" -> s.attribute(JsonConventions.utf16Max).asJson,
      "minLength" -> s.attribute(JsonConventions.pointsMin).asJson,
      "maxLength" -> s.attribute(JsonConventions.pointsMax).asJson
    ).dropNullValues.deepMerge(constraints(s.validator))

  private def shortName(name: Schema.SName): String =
    val leaf = name.fullName.split('.').last.stripSuffix("$")
    val suffix = name.typeParameterShortNames.map(_.split('.').last).mkString
    if leaf == "FieldChange" && suffix == "CardFace" then "CardFaceChange"
    else leaf + suffix

  private def owner(schema: Schema[?], fallback: String): String =
    val fromPackage = schema.name.flatMap { name =>
      name.fullName.split('.').toList match
        case "services" :: domain :: "objects" :: _ => Some(domain)
        case _ => None
    }
    // Explicit wire aliases hide the private helper records and their package names.
    val projected = schema.name.map(_.fullName).collect {
      case "AgentLink" | "Email" | "PairingCode" | "InviteCode" => "identity"
      case "Circle" | "FriendInvitationSubject" => "social"
      case "AvatarView" | "BodyDoneReason" => "world"
      case "RoomTarget" | "InviteTarget" | "Line" => "agent"
      case "ConflictReason" | "ForbiddenReason" => "system"
      case "ReportRequest" => "community"
    }
    schema.attribute(JsonConventions.serviceKey).orElse(fromPackage).orElse(projected).getOrElse(fallback)

  private def register(name: String, service: String, shape: Json): Json =
    val full = shape.mapObject(_.add("title", name.asJson).add("x-service", service.asJson))
    definitions.get(name) match
      case Some(previous) =>
        require(previous == full, s"Conflicting definitions for $name: $previous and $full")
      case None => definitions.update(name, full)
    reference(name)

  private def record(product: SProduct[?], service: String, tag: Option[(String, String)]): Json =
    val fields = product.fields.filterNot(f => tag.exists(_._1 == f.name.encodedName))
    val common = fields.map(field => field.name.encodedName -> project(field.schema, service))
    val required = fields.filterNot(_.schema.schemaType.isInstanceOf[SOption[?, ?]]).map(_.name.encodedName)
    val marker = tag.map { case (key, value) =>
      key -> Json.obj("type" -> "string".asJson, "const" -> value.asJson)
    }
    Json.obj(
      "type" -> "object".asJson,
      "properties" -> Json.obj((marker.toList ++ common)*),
      "required" -> (tag.map(_._1).toList ++ required).asJson,
      "additionalProperties" -> false.asJson
    )

  private def union(sum: SCoproduct[?], service: String, parent: String): Json =
    sum.discriminator match
      case None => Json.obj("oneOf" -> sum.subtypes.map(project(_, service)).asJson)
      case Some(discriminator) =>
        val key = discriminator.name.encodedName
        val branches = sum.subtypes.map { child =>
          val name = child.name.getOrElse(throw IllegalArgumentException(s"Unnamed branch in $parent"))
          val tag = discriminator.mapping.collectFirst {
            case (label, ref) if ref.name == name => label
          }.getOrElse(shortName(name))
          val component = if parent == "ClientFrame" || parent == "ServerFrame" then tag else parent + tag
          val shape = child.schemaType match
            case product: SProduct[?] => record(product, service, Some((key, tag)))
            case _ => throw IllegalArgumentException(s"Expected record at $parent.$tag")
          register(component, service, shape.deepMerge(annotations(child)))
          tag -> (referenceRoot + component)
        }
        require(branches.map(_._1).distinct.size == branches.size, s"Duplicate discriminator in $parent")
        Json.obj(
          "oneOf" -> branches.map { case (_, ref) => Json.obj("$ref" -> ref.asJson) }.asJson,
          "discriminator" -> Json.obj("propertyName" -> key.asJson, "mapping" -> branches.toMap.asJson)
        )

  private[system] def project(s: Schema[?], fallback: String): Json =
    val service = owner(s, fallback)
    val name = s.name.map(shortName)
    val base = s.schemaType match
      case opt: SOption[?, ?] => return project(opt.element, service).deepMerge(constraints(s.validator))
      case array: SArray[?, ?] =>
        Json.obj("type" -> "array".asJson, "items" -> project(array.element, service))
      case product: SProduct[?] => record(product, service, None)
      case entries: SOpenProduct[?, ?] =>
        require(entries.fields.isEmpty, "Mixed fixed and dynamic fields require an explicit contract")
        Json.obj("type" -> "object".asJson, "additionalProperties" -> project(entries.valueSchema, service))
      case sum: SCoproduct[?] => union(sum, service, name.getOrElse(""))
      case ref: SRef[?] => reference(shortName(ref.name))
      case _: SString[?] => Json.obj("type" -> "string".asJson)
      case _: SNumber[?] => Json.obj("type" -> "number".asJson, "format" -> "double".asJson)
      case _: SBoolean[?] => Json.obj("type" -> "boolean".asJson)
      case _: SInteger[?] if s.format.contains("int64") =>
        Json.obj("type" -> "integer".asJson,
          "minimum" -> (-JsonConventions.maxSafeInteger).asJson, "maximum" -> JsonConventions.maxSafeInteger.asJson)
      case _: SInteger[?] =>
        Json.obj("type" -> "integer".asJson, "format" -> "int32".asJson,
          "minimum" -> Int.MinValue.asJson, "maximum" -> Int.MaxValue.asJson)
      case _ => throw IllegalArgumentException(s"Unsupported schema $name")
    // Tapir lifts element attributes onto collection wrappers. Only the element is branded.
    val shape = s.schemaType match
      case _: SArray[?, ?] | _: SOpenProduct[?, ?] => base.deepMerge(constraints(s.validator))
      case _ => base.deepMerge(annotations(s))
    name match
      case None => shape
      case Some(alias @ ("Email" | "PairingCode" | "InviteCode")) =>
        register(alias, service, shape.mapObject(_.add("x-brand", alias.asJson)))
      case Some("PilotLeaseId") =>
        register("PilotLeaseId", service, shape.deepMerge(Json.obj(
          "minLength" -> 36.asJson, "maxLength" -> 36.asJson,
          "pattern" -> "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$".asJson)))
      case Some(component) => register(component, service, shape)
