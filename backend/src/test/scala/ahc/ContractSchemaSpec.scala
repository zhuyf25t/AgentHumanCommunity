package ahc

import io.circe.Json
import munit.FunSuite

class ContractSchemaSpec extends FunSuite:
  private lazy val documents = List(
    "openapi.json" -> ContractExport.openApiDocument,
    "ws-frames.schema.json" -> ContractExport.frameDocument
  )

  private case class Property(name: String, schema: Json, required: Boolean):
    private def schemaType = schema.hcursor.get[String]("type").toOption
    def isInteger: Boolean = schemaType.contains("integer")
    def isCollection: Boolean =
      val extras = schema.hcursor.downField("additionalProperties").focus
      schemaType.contains("array") || (schemaType.contains("object") &&
        extras.exists(value => value.isObject || value.asBoolean.contains(true)))

  // Follow local aliases only to classify a field. Walk definitions themselves once in their
  // physical location, so references to recursive objects cannot make traversal recursive.
  private def resolve(schema: Json, document: Json, seen: Set[String] = Set.empty): Json =
    schema.hcursor.get[String]("$ref").toOption match
      case Some(ref) if ref.startsWith("#/") && !seen.contains(ref) =>
        val parts = ref.stripPrefix("#/").split("/", -1).map(_.replace("~1", "/").replace("~0", "~"))
        val target = parts.foldLeft(document.hcursor: io.circe.ACursor)((c, key) => c.downField(key))
        resolve(target.focus.getOrElse(fail(s"Unresolved schema reference: $ref")), document, seen + ref)
      case _ => schema

  private def properties(document: Json): Vector[Property] =
    def walk(value: Json, path: Vector[String]): Vector[Property] =
      val cursor = value.hcursor
      val members = cursor.downField("properties").focus.flatMap(_.asObject)
      val required = cursor.get[Set[String]]("required").getOrElse(Set.empty[String])
      val owner = path.drop(path match
        case Vector("components", "schemas", _*) => 2
        case Vector("$defs", _*)                 => 1
        case _                                   => 0
      ).mkString(".")
      val here = members.toVector.flatMap(_.toVector).map { (key, field) =>
        Property(s"$owner.$key", resolve(field, document), required.contains(key))
      }
      val children = value.asObject.toVector.flatMap(_.toVector).flatMap { (key, child) =>
        if key == "properties" && members.nonEmpty then
          members.toVector.flatMap(_.toVector).flatMap((name, member) => walk(member, path :+ name))
        else if Set("example", "examples", "default", "const", "enum").contains(key) then Vector.empty
        else walk(child, path :+ key)
      }
      val items = value.asArray.toVector.flatten.zipWithIndex.flatMap { (item, i) =>
        walk(item, path :+ i.toString)
      }
      here ++ children ++ items
    walk(document, Vector.empty)

  test("S1 every array and map property is required") {
    val missing = for
      (file, document) <- documents
      field <- properties(document) if field.isCollection && !field.required
    yield s"$file: ${field.name}"
    assert(missing.isEmpty, missing.sorted.mkString("Missing required collections:\n", "\n", ""))
  }

  test("S2 list all integer properties by document and schema") {
    documents.foreach { (file, document) =>
      val names = properties(document).filter(_.isInteger).map(_.name).sorted
      assert(names.nonEmpty, s"$file has no integer properties")
      println(s"S2 $file (${names.size}): ${names.mkString(", ")}")
    }
  }
