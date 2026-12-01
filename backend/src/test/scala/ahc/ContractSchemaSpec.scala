package ahc

import ahc.infrastructure.{ApiRouter, Auth}
import io.circe.Json
import io.circe.syntax.*
import sttp.apispec.openapi.circe.*
import sttp.tapir.{AnyEndpoint, EndpointInput}
import sttp.tapir.docs.openapi.OpenAPIDocsInterpreter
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

  // Match the JSON representation written by ContractExport's dropNullValues printer.
  private def tapirDocument(endpoints: List[AnyEndpoint]): Json =
    OpenAPIDocsInterpreter().toOpenAPI(endpoints, "AgentHumanCommunity API", "v1").asJson.deepDropNullValues

  private lazy val exported = ContractExport.openApiDocument.deepDropNullValues

  private def operations(document: Json): Map[(String, String), Json] =
    val methods = Set("get", "put", "post", "delete", "options", "head", "patch", "trace")
    val paths = document.hcursor.downField("paths").focus.flatMap(_.asObject).getOrElse(fail("missing paths"))
    (for
      (path, item) <- paths.toVector
      (method, operation) <- item.asObject.getOrElse(fail(s"invalid path item $path")).toVector
      if methods.contains(method)
    yield (path, method) -> operation).toMap

  private def usesCredentials(input: EndpointInput[?]): Boolean = input match
    case i if i == Auth.credentials => true
    case p: EndpointInput.Pair[?, ?, ?] => usesCredentials(p.left) || usesCredentials(p.right)
    case m: EndpointInput.MappedPair[?, ?, ?, ?] => usesCredentials(m.input)
    case _ => false

  test("017 S1 no operation advertises anonymous access through an empty security requirement") {
    operations(exported).foreach { (key, operation) =>
      operation.hcursor.downField("security").focus.foreach { security =>
        val requirements = security.asArray.getOrElse(fail(s"$key security must be an array"))
        assert(!requirements.contains(Json.obj()), s"$key lists an empty security requirement")
      }
    }
  }

  test("017 S2 components declare exactly the session cookie and agent bearer schemes") {
    val expected = Json.obj(
      "sessionCookie" -> Json.obj("type" -> Json.fromString("apiKey"), "in" -> Json.fromString("cookie"),
        "name" -> Json.fromString("ahc_session")),
      "agentBearer" -> Json.obj("type" -> Json.fromString("http"), "scheme" -> Json.fromString("bearer"))
    )
    assertEquals(exported.hcursor.downField("components").downField("securitySchemes").focus, Some(expected))
  }

  test("017 S3 every operation using Auth.credentials requires either cookie or bearer in order") {
    val securedEndpoints = ApiRouter.endpoints.filter(e => usesCredentials(e.securityInput))
    assert(securedEndpoints.nonEmpty, "expected endpoints using Auth.credentials")
    val expectedKeys = operations(tapirDocument(securedEndpoints)).keySet
    assertEquals(expectedKeys.size, securedEndpoints.size)
    val published = operations(exported).flatMap { (key, op) =>
      op.hcursor.downField("security").focus.map(key -> _)
    }
    val required = Json.arr(Json.obj("sessionCookie" -> Json.arr()), Json.obj("agentBearer" -> Json.arr()))
    assertEquals(published, expectedKeys.iterator.map(_ -> required).toMap)
  }

  test("017 S4 public world info and session lifecycle operations omit security") {
    val published = operations(exported)
    val publicOperations = List(
      ("/api/v1/world/info", "get"), ("/api/v1/identity/register", "post"),
      ("/api/v1/identity/login", "post"), ("/api/v1/identity/logout", "post"),
      ("/api/v1/agent/tools", "get")
    )
    publicOperations.foreach { key =>
      val op = published.getOrElse(key, fail(s"missing public operation $key"))
      assert(op.hcursor.downField("security").focus.isEmpty, s"$key declares security")
    }
  }

  test("017 S5 all other fields structurally match the original Tapir OpenAPI document") {
    def withoutAuthMetadata(document: Json): Json =
      val stripped = operations(document).keys.foldLeft(document) { case (doc, (path, method)) =>
        doc.hcursor.downField("paths").downField(path).downField(method)
          .withFocus(_.mapObject(_.remove("security"))).top.getOrElse(fail(s"missing $method $path"))
      }
      stripped.hcursor.downField("components").withFocus(_.mapObject(_.remove("securitySchemes")))
        .top.getOrElse(fail("missing components"))

    assertEquals(withoutAuthMetadata(exported), withoutAuthMetadata(tapirDocument(ApiRouter.endpoints)))
  }
