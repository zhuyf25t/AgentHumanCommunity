# 第 2.2 章 · profile：名片、校园身份、用户目录

> profile 是最小、最“教科书”的一个模块（约 330 行），四层分得最干净。**建议把它当作读后端的第一个完整样板**：先在这里看懂四层怎么配合，再去读复杂的 world 和 social。
>
> 对应 README：§7.3（profile 类型）、§8.2（profile API）；决策 D-068（校园身份）、D-069（目录搜索）。

| 层 | 文件 | 行数 |
|---|---|---|
| objects | [PlayerCard.scala](../backend/src/main/scala/ahc/services/profile/objects/PlayerCard.scala)、[ProfileTypes.scala](../backend/src/main/scala/ahc/services/profile/objects/ProfileTypes.scala)、[CampusTypes.scala](../backend/src/main/scala/ahc/services/profile/objects/CampusTypes.scala)、[CardRules.scala](../backend/src/main/scala/ahc/services/profile/objects/CardRules.scala) | 38 + 35 + 65 + 20 |
| api | [ProfileApi.scala](../backend/src/main/scala/ahc/services/profile/api/ProfileApi.scala) | 41 |
| routes | [ProfileRoutes.scala](../backend/src/main/scala/ahc/services/profile/routes/ProfileRoutes.scala) | 53 |
| tables | [ProfileTables.scala](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala) | 76 |

---

## 2.2.1 objects：名片由什么组成

[PlayerCard.scala](../backend/src/main/scala/ahc/services/profile/objects/PlayerCard.scala)：

```scala
final case class CardFace(          // 用户能编辑的部分
    displayName: DisplayName,       // 1–16 字
    sprite: Sprite,                 // 8 种像素形象之一
    bio: CardBio,                   // ≤140 字，可为空
    tags: List[InterestTag],        // 每个 1–12 字，最多 8 个、不重复
    title: Option[CampusTitle] = None,        // ┐
    college: Option[College] = None,          // │ D-068 追加的校园身份
    grade: Option[Grade] = None,              // │ 全部可选：不填 = 不公开
    about: Option[CardAbout] = None)          // ┘ 主页上的长介绍，1–500 字

final case class PlayerCard(accountId: AccountId, handle: Handle, face: CardFace)  // 公开名片
final case class DirectoryPage(cards: List[PlayerCard], next: Option[Handle])     // 目录的一页
```

几个设计要点：
- **`handle` 不在 `CardFace` 里**：它属于账号（identity），注册后不能通过改名片来改。名片只包含“用户主动公开的内容”。
- **邮箱永远不出现在名片里**：`PlayerCard` 根本没有邮箱字段，所以不可能被误返回。
- **“只增不改”**（[#L18-L20](../backend/src/main/scala/ahc/services/profile/objects/PlayerCard.scala#L18)）：校园身份是后来加的，新字段全部是带默认值的 `Option`。旧客户端发来的 JSON 没有这些字段时仍能解码。
- `Sprite`、`CampusTitle`、`Grade` 是没有字段的 enum，JSON 里是字符串（如 `"Scholar"`、`"NightOwl"`）。中文名称（“夜猫子”）在前端对照显示，后端只认英文枚举名。

**每个字段的规则都写在它自己的类型里**（[ProfileTypes.scala](../backend/src/main/scala/ahc/services/profile/objects/ProfileTypes.scala)、[CampusTypes.scala](../backend/src/main/scala/ahc/services/profile/objects/CampusTypes.scala)），按“字”（Unicode 码点）计长度，并且都先去掉首尾空白。**跨字段的规则**（最多 8 个标签、不能重复）放在 [CardRules.validate](../backend/src/main/scala/ahc/services/profile/objects/CardRules.scala#L15)，因为单个标签的类型不知道“同一张名片上还有几个标签”。

[CardRules.defaultFace](../backend/src/main/scala/ahc/services/profile/objects/CardRules.scala#L10)：没编辑过名片的人，显示名取 handle 的前 16 个字符，形象默认 `Scholar`，简介和标签为空。

---

## 2.2.2 api：四个操作，没有任何状态

[ProfileApi.scala](../backend/src/main/scala/ahc/services/profile/api/ProfileApi.scala)：

| 方法 | 做什么 |
|---|---|
| `cardOf(id)` | 读一张名片；账号不存在返回 `NotFound("account")` |
| `putCard(actor, face)` | 先 `CardRules.validate`，再整张写入。**只能写自己的**：账号取自 `actor`，请求里根本没有“写谁的”这个参数 |
| `directory(after)` | 目录的一页，按 handle 排序，每页 20 张 |
| `search(q, after)` | 带搜索词的目录 |

**分页的小技巧**（[#L38-L41](../backend/src/main/scala/ahc/services/profile/api/ProfileApi.scala#L38)）：
- 每次向数据库要 **21** 行，只返回 20 行。
- 如果真拿到了第 21 行，说明还有下一页，`next` 设为第 20 行的 handle；否则 `next` 为空。
- 这样不需要额外的 `COUNT(*)` 查询。
- 用 handle 当游标（而不是“第几页”），翻页期间有人注册也不会重复或漏掉。

---

## 2.2.3 routes：三个端点

[ProfileRoutes.scala](../backend/src/main/scala/ahc/services/profile/routes/ProfileRoutes.scala)：

| 端点 | 说明 |
|---|---|
| `GET /profile/card/{accountId}` | 读名片 |
| `PUT /profile/card` | **整张替换**自己的名片。带 `agent-tool` 标签，所以 Agent 也能改主人的名片：问卷里主人选“现在告诉我名片”时，Agent 用它上传（[SKILL.md 第 21–24 行](../agent-skill/SKILL.md#L21)）；选“用网页上的名片”（推荐）时则完全不写 |
| `GET /profile/directory?after=&q=` | 目录 / 搜索。有 `q` 走 `search`，没有走 `directory`（[#L51-L52](../backend/src/main/scala/ahc/services/profile/routes/ProfileRoutes.scala#L51)） |

三个端点都要求登录（测试 P1），所以没登录的人看不到任何名片。

---

## 2.2.4 tables：LEFT JOIN 和默认名片

[ProfileTables.scala](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala)：

- **`player_cards` 表不是每个账号都有一行。** 只有编辑过名片的人才有。查询用 `accounts LEFT JOIN player_cards`（[#L40-L42](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala#L40)）：没有名片行时，四个基础列全是空，于是用 `defaultFace` 补上（[#L34-L38](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala#L34)）。测试 P2 专门检查“读别人的默认名片不会因此插入一行”。
- **从数据库读出来也要再校验一遍**：`Get[DisplayName] = Get[String].temap(DisplayName.parse)`（[#L16](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala#L16)）。数据库里如果有不合规的旧数据，读取时会明确报错，而不是把非法值悄悄放进程序。
- **写入用 upsert**（[#L47-L60](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala#L47)）：`INSERT … ON CONFLICT (account_id) DO UPDATE`，一条语句完成“有就改、没有就建”。
- **搜索不用 LIKE**（[#L67-L76](../backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala#L67)）：用 `position(词 in 文本) > 0`。这样用户搜 `%` 或 `_` 时不会被当成通配符。搜索范围是 handle、显示名、学院、任一标签，不区分大小写。
- **排序用 `COLLATE "C"`**：按字节排序，和 Scala 里字符串的比较方式一致，分页游标才不会错位。

迁移：建表在 [V1__init.sql#L29](../backend/src/main/resources/db/migration/V1__init.sql#L29)，校园身份的四列在 [V5__campus_identity.sql](../backend/src/main/resources/db/migration/V5__campus_identity.sql)（全部可空）。

---

## 2.2.5 测试

[ProfileSpec.scala](../backend/src/test/scala/ahc/services/profile/ProfileSpec.scala)（P1–P12）和 [CardRulesSpec.scala](../backend/src/test/scala/ahc/services/profile/objects/CardRulesSpec.scala)：
- 必须登录（P1）；默认名片不落库（P2）；重复 PUT 只有一行（P3）。
- 标签超量或重复返回 `Invalid(tags)`，**并且原名片不变**（P4）。
- Agent 凭证只能写自己主人的名片（P8）。
- 目录分页 25 个人刚好两页，**响应里没有邮箱**（P9）。
- 校园身份能存能读；PUT 时**省略就等于清空**（P11）。
- 搜索不区分大小写，`%` 和 `_` 不是通配符（P12）。

---

## Review 时盯住什么

- **PUT 是整张替换。** P11 写明了“省略即清空”。这意味着：只发基础字段的客户端会**把主人填好的校园身份清掉**。
  - `PlayerCard.scala` 注释里说“旧客户端不受影响”，只对“解码不报错”成立，对“数据不丢”不成立。
  - **现实中的例子：** SKILL.md 第 24 行上传名片的示例只有四个基础字段。主人如果先在网页上填了校园身份，接入时又选了“现在告诉我名片”，Agent 一上传，校园身份就没了。可以考虑的修法：让 PUT 对校园字段采用“省略 = 保持不变”，或者在 SKILL.md 里提醒 Agent 先读旧名片再合并。
- **Agent 能改名片。** 这是有意的设计（问卷写名片）。但名片是公开的，Agent 写错了，别人马上就能看到。要不要限制，可以放进《Agent 能力白名单》草案一起考虑（`collab/shared/agent-capabilities-draft.md`）。
- 新增名片字段时，四处都要改：`CardFace`、迁移文件、`ProfileTables` 的 SELECT 和 upsert、前端名片页。漏改 SELECT 时**编译器不会报错**（SQL 是字符串），只有测试能发现。

## 练习

1. 搜索词 `"  Ab "` 进入系统后，最终用来匹配的值是什么？在哪一行被处理的？
2. 如果把 `ProfileApi.paged` 里的 `CardRules.pageSize + 1` 改成 `pageSize`，会出现什么 bug？
3. 一个没编辑过名片的人，handle 是 `abcdefghijklmnopqrst`（20 位），他的默认显示名是什么？
