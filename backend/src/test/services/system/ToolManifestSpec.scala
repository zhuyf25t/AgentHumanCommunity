package services.system

import io.circe.Json
import io.circe.parser.parse
import munit.FunSuite
import services.system.routes.ApiRouter
import services.system.utils.ToolManifest

final class ToolManifestSpec extends FunSuite:
  private def json(raw: String): Json = parse(raw).fold(throw _, identity)
  private val doc = ContractExport.toolsDocument
  private val tools = doc.hcursor.get[List[Json]]("tools").fold(throw _, identity)
  private val defs = doc.hcursor.downField("$defs").focus.getOrElse(Json.Null)

  test("only registered Bearer tools, ordered, without pilot-only roots") {
    val names = tools.map(_.hcursor.get[String]("name").fold(throw _, identity))
    assertEquals(names.length, 15)
    assertEquals(names, names.distinct.sorted)
    assertEquals(names.filter(_.startsWith("profile.")),List("profile.card.skin","profile.skins"))
    assertEquals(tools.count(_.hcursor.get[Boolean]("gated").contains(true)),9)
    assertEquals(tools.count(_.hcursor.get[Boolean]("csrf").contains(true)),6)
    val reachable = defs.asObject.toList.flatMap(_.keys).toSet
    assert(Set("Tile","PortalBrief","ZoneCount","CommandError","AgentAction","ConversationId").subsetOf(reachable))
    assert(!reachable.contains("PilotLeaseId") && !reachable.contains("ArtIndex"))
    assertEquals(ToolManifest.build(ApiRouter.apiMessages.reverse,ContractExport.openApiDocument),doc)
    assertEquals(json(ContractExport.toolsBody),doc)
    assert(ContractExport.toolsBody.endsWith("}\n"))
  }

  test("schema positions rewrite local references, literal examples and defaults keep their data") {
    val source = json("""{"properties":{"p":{"$ref":"#/components/schemas/T"}},"examples":[{"$ref":"literal"}],"default":{"$ref":"literal"}}""")
    val actual = ToolManifest.rewrite(source,_ => "#/$defs/T")
    assertEquals(actual, json("""{"properties":{"p":{"$ref":"#/$defs/T"}},"examples":[{"$ref":"literal"}],"default":{"$ref":"literal"}}"""))
  }

  test("cycles are finite, unreachable definitions are excluded, dangling references fail") {
    val openApi = json("""{"components":{"schemas":{"T":{"$ref":"#/components/schemas/T"},"U":{"type":"integer"}}}}""")
    val result = ToolManifest.reachable(List(json("""{"$ref":"#/components/schemas/T"}""")),openApi)
    assertEquals(result,json("""{"T":{"$ref":"#/$defs/T"}}"""))
    intercept[IllegalArgumentException] {
      ToolManifest.reachable(List(json("""{"$ref":"#/components/schemas/Missing"}""")),openApi)
    }
  }

  test("path and query merge by location, excluding host headers") {
    val item = json("""{"parameters":[{"name":"id","in":"path","schema":{"type":"string"}}]}""")
    val op = json("""{"parameters":[{"name":"X-AHC-Pilot","in":"header","schema":{"type":"string"}},{"name":"size","in":"query","schema":{"type":"integer"}}]}""")
    val projected = ToolManifest.input(item,op)
    assert(!projected.noSpaces.contains("Pilot"))
    assertEquals(projected.hcursor.downField("path").get[List[String]]("required").toOption, Some(List("id")))
    assertEquals(projected.hcursor.downField("query").get[List[String]]("required").toOption, Some(List.empty[String]))
    assertEquals(ToolManifest.output(json("""{"responses":{"204":{"description":"no content"}}}""")),Json.Null)
  }

  test("missing Tile.y is reported at the originating action") {
    val broken = ContractExport.openApiDocument.hcursor.downField("components").downField("schemas")
      .downField("Tile").downField("required").set(json("""["x"]""")).top.getOrElse(Json.Null)
    val failure = intercept[IllegalArgumentException](ToolManifest.build(ApiRouter.apiMessages,broken))
    assert(failure.getMessage.contains("agent.act") && failure.getMessage.contains("Tile"))
  }
