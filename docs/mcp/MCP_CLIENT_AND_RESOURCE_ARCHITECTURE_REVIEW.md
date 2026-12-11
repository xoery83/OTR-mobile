# MCP 多客户端准入与资源证明｜小范围架构评审

2026-12-11 NZDT。范围是远程消费者授权和现有 Backend。本文区分已实现的客户端配置变更和等待 Owner 决策的令牌合同建议。

## 1. 可独立交付的多客户端准入

Managed DEV 的持续运行可以配置 `managedDev.clients`，每项包含既有签发方登记的 `clientId` 和精确 HTTPS `redirectUri`。现有 `managedDev.clientId` 和 `redirectUri` 单项配置继续有效。两种格式互斥。持续运行缺少明确清单或原有单项配置时，Host 拒绝启动。有限 QA 仍使用原有单项机制。

浏览器审批核对签发方提供的 Client 与回调配对。签发方复用已有同意时可能只返回回调地址。多客户端模式需要先获得可信的 Client 和回调配对，缺少配对时拒绝该返回。原单项配置维持现有兼容行为。当前 GoTrue 在新页面复用已有同意、仅返回回调 URL 时，多客户端模式会拒绝跳转。悉尼配置切换前须取得可信的配对证据并实际验证 ChatGPT 重连。OAuth 令牌、业务 Consent、状态 Reader 和 L3 审批均使用同一准入条件。Native 的 ChatGPT 和 Claude 显示映射与 MCP 准入职责独立。多项配置中的显示映射会校验该 Client 的已登记回调属于相应 Provider。只有存在真实连接证明的映射才用于相应显示，添加其他注册客户端不需要在资源服务器代码写入平台名。

现有准入列表及签发方实际注册记录由 Auth/Backend 维护。新增或撤回 Client 属于已保护配置的正常变更。上线前核对注册回调、已授权 Grant 和撤销行为。多客户端代码不改变签发方、Resource Binding、OAuth Scope 或业务权限。没有实际部署名单，也没有 Claude 连接通过结论。

## 2. 四层约束

| 层 | 必需的安全结果与当前实施 |
| --- | --- |
| MCP / OAuth | 客户端在授权和令牌请求发送规范资源，MCP 资源服务验证令牌确实签给本资源。严格拒绝无效、过期、错误资源和不受信任的令牌。OAuth 允许 JWT 和不透明令牌。MCP 安全规范允许受众声明或另一种可信的受众证明。使用 RFC 9068 JWT 访问令牌时，JWT 的 `aud` 仍应包含当前资源。规范允许多个预期接收方；这需要明确的隔离设计。 |
| Claude | 对外可达的远程 MCP、正常 OAuth、Claude 官方回调及所选客户端登记方式。Free 允许一个自定义连接器。悉尼预检已到同意页；Free 的完整登录、换码、刷新和工具调用未观察。本轮没有发现 Claude 要求签名令牌的 `aud` 必须是单项、或要求 Trip.XO 用固定的字段名表达业务授权。 |
| Trip.XO 安全成果 | 只接受受信任签发者面向该规范 MCP 资源发出的有效令牌，绑定当前合法 Client、普通 Account、会话或 Grant、最小业务范围与实时撤销。业务 Consent、Trip ACL、操作审批和回执继续按原合同。普通 App、Data API、Storage 与 MCP 的凭据隔离必须通过。 |
| Trip.XO 当前实施 | Managed 路径只解析精确 MCP 字符串或单元素数组，并要求 JWT 的 `client_id`、`session_id` 等字段以接入现有验证链。单项受众以及字段表达是本项目当前发行配置。已登记 Client 列表属于准入管理，可独立变更。 |

[MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [MCP 受众与令牌限制](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations#access-token-privilege-restriction) · [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707.html) · [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068.html#section-4) · [RFC 7662](https://www.rfc-editor.org/rfc/rfc7662.html#section-2.2) · [Claude 官方连接器说明](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## 3. 公开实现为何采用不同检查

| 实现 | 使用的证明及安全边界 |
| --- | --- |
| FastMCP Remote OAuth 的 SupabaseProvider | 由 Supabase Hosted Auth 登录并验证其签名与签发方；官方明确指出当前资源指示符缺口使接收方无法证明令牌专门签给该 MCP 服务。它能互通的部分不能替代资源证明。 |
| FastMCP OAuth Proxy | 上游账户认证与面向 MCP 的签发是两条信任链。Proxy 只从自己的授权流程取得上游凭据，并向 MCP 客户端发独立、限定资源的令牌。专用令牌无法直接访问上游。优势是兼容上游身份，代价是 Proxy 必须负责授权状态、令牌轮换和回调安全。 |
| Cloudflare OAuth Provider | 官方实现把受保护资源标识与授权及实际令牌校验绑定，也提供分开的授权端和资源服务实例。受众校验依靠已登记资源标识与授权状态；资源服务必须拒绝给其他资源的令牌。它提供标准参考，当前技术栈和部署约束需另外核对。 |
| JWT 与令牌检查 | 发行方可把准确 URI 写入受信任 JWT，资源服务验签和验证对应 URI；也可由资源服务使用受保护的 RFC 7662 检查接口取得同一令牌的有效状态和目标受众等授权属性。检查返回有效或任意受众仍不够，必须逐笔证明这枚令牌面向规范 MCP。多受众仅表示真正给多个接收方签发。RFC 8707 建议小心这类受众间可重放性。 |
| Supabase #2894 的双受众候选 | 保留普通 `authenticated` 是为用户接口和 Data API 兼容。MCP URI 在数组中可证明目标之一，不能单靠这一点证明与 Trip.XO 普通业务面的隔离。该候选尚未正式发布。项目若未来采用，应通过签发阶段规范化或审查每个实际接收方的拒绝条件。 |

[FastMCP Hosted Supabase 集成](https://gofastmcp.com/docs/integrations/supabase) · [FastMCP OAuth Proxy 令牌架构](https://gofastmcp.com/docs/servers/auth/oauth-proxy#token-architecture) · [Cloudflare 授权服务器说明](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/authorization-server.md) · [Supabase Auth #2894](https://github.com/supabase/auth/pull/2894)

## 4. 当前悉尼 Hosted Auth 能否给出等效证明

**没有发现项目当前版本已提供且符合合同的方式。** 悉尼实测是 `v2.199.0`。授权能暂存请求资源；正式换码、会话和刷新未保留这条证据。Token Hook、OAuth Client Registration、Grant、回调和 OIDC 用户信息各自能证明身份或同意的一部分。当前资源服务器无法从这些部分绑定**同一访问令牌**和它被签发时的目标资源。可达的 HTTPS 回调也不能证明令牌只能用于该 MCP。Details/Consent 签发前的信息没有一个经支持的机制延续到当前签发和刷新。当前发行版没有发现可返回等效绑定的 Hosted 检查接口。现有 ChatGPT Hook 按已登记 Client 限定受众，说明该客户端已有专用凭据路径。若仅扩展 Client 到 Audience 的映射，仍无法让 Hosted Auth 按每次授权、换码与刷新中的 `resource` 校验请求。它可以延续已存在的兼容路径，但不能独立作为 Beta 标准方案。

若正式 Hosted 服务将来提供针对该令牌且可验证的有效状态、签发方、资源、Client、Account 和 Grant，允许用一个经审批的等效证明配置保持相同安全成果。平台如果验证绑定后签发标准 JWT，也可直接复用现有签名链。上线需要真实请求复测，元数据广告、上游 PR 或 Schema 变化不足以单独视为通过。

[根因与悉尼读回报告](https://github.com/xoery83/OTR-mobile/pull/514) · [Auth 发行版源码](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go) · [复现记录](../ops/mcp-resource-audience-20261130/HANDOFF.md)

## 5. 方案比较

| 方案 | 安全性 / ChatGPT 兼容 | 工程与维护估算 | 多 AI Client |
| --- | --- | --- | --- |
| 正式 Hosted 绑定可用后保留原路径 | 现有 Supabase issuer 和账号最容易沿用，须按真实签发形态验证隔离、升级、刷新、撤销、旧连接和新的单独账号。 | 3–6 工程人日，供应商上线时间未知。长期维护低。可并行准备，Beta 不能只有这条路。 | 新客户端通过同一登记、批准和准入列表，少量供应商互通回归。 |
| 现有 Backend 模块使用成熟 OAuth 授权组件，继续用 Supabase 验证身份 | 专为规范资源签发 MCP 凭据，并保持目前 ACL、风险控制与 Auth 主体。旧 ChatGPT issuer 需要受控迁移和真实重连。已有连接保持原授权路径直到完成迁移验证。 | 3–5 人日可完成隔离验证，约 12–20 人日含安全整合、轮换、恢复、Reader、双客户端验证。长期维护中至高。 | 同一套资源令牌与授权管理可用于所有已登记 AI 客户端。推荐作为独立于上游发布的技术验证方向，须先获架构授权。 |
| 使用正式支持 RFC 8707 的托管授权方，并以现有 Supabase 账户为上游身份 | 仍有独立授权签发责任，需要验证上游身份联邦、同一 Account 映射、退出和撤权、独立签发密钥及旧 ChatGPT 迁移。 | 约 8–15 工程人日，供应商审查和费用另计。运维负担中等，新增供应商绑定。 | 注册方式和扩展能力由实际支持的套餐和开放标准决定。 |

工程成本是人日粗估，从选定方案和相应授权起算。真实账号协助、采购、供应商等待和正式发布另计。

Backend 承担第二个方案时，可以复用现有用户会话、Account ID、品牌同意界面和业务 Consent 语义、业务 ACL 以及签名候选的现有同步链路。授权模块承担新增的 OAuth 授权角色。它需要为已登记 Client 和规范资源建立并验证本次授权，向客户端提供专用令牌，管理会话或 Grant 与撤销，使用独立密钥或受保护的令牌检查。现有 Supabase 登录体系和账号继续作为同一身份信任根。Supabase 用户或管理令牌留在对应信任边界，资源端通过已有业务端口执行业务。纯代理如果继续把 Supabase 原令牌给消费者，仍无法弥补当前资源绑定缺口。即使运行在同一服务，新增 OAuth 签发职责及任何 Grant 持久化改动仍需 Owner 批准，避免形成并行授权真相。

## 6. 拟修订条款，待 Owner 决定

1. **资源与发行证明。** 只接受可验证地面向规范 MCP 资源的有效凭据。允许经审批的签名 JWT 配置，或签发方受保护的令牌检查。前者必须按其已发布配置验证签发方、签名和受众；后者必须同时证明该令牌有效和它的明确资源。单独的 `authenticated`、缺失受众、任意受众以及客户端提交的声明均不足。支持多个接收方需要独立证明资源之间无法越权使用，当前发行继续使用单一 MCP 受众。
2. **统一授权上下文。** Auth 必须从受信任证据得出同一个 Account、正式登记的 Client、Grant／会话、资源、最小业务权限和有效期。字段名可由已审核适配器规范化；当前 `client_id`、`session_id`、业务 Consent 是 Managed Supabase 配置的字段实现。规范化不得用邮箱、公开元数据或推测补全权限。撤销与刷新须保留原授权边界。
3. **保持各业务层。** 现有 Consent、Trip ACL、L1/L2 Preview、CAS、Idempotency、Receipt、L3 可信审批都继续生效。任何访问令牌只用于它的目标服务；普通 App、Data API 和 Storage 的隔离必须回归。状态 Reader 仍以 Auth 的当前证据判断。
4. **保护范围。** 第一项多客户端准入代码与令牌合同修订可分别验收。本评审不批准新签发角色、并行 Grant 数据库、DCR、回调放宽、旧连接迁移或部署。若批准第二个方案的隔离验证，先用注册客户端和已有合成账号证明错资源拒绝、刷新与撤销、主体隔离、旧 ChatGPT 兼容，再进入新 Claude 登录和自然语言读取。

[现行冻结 Auth 合同](MCP_AUTH_CONTRACT.md) · [消费者验收](MCP_CONSUMER_TASK_E2E.md)

## Simplification

移除单一客户端准入这一实现限制，复用现有 OAuth 登记、业务 Consent 和权限链。资源证明的拟议修订只限定必须达到的安全结果，避免把某个供应商的令牌字段写成产品要求。此次没有增加依赖、服务或用户步骤。
