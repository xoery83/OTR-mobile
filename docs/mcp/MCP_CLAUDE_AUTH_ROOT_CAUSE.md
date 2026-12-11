# Trip.XO Claude 私有接入根因与 Beta 选项

2026-12-11 NZDT。依据悉尼 Shared DEV 的只读回读、发行版源码、原消费者证据及官方协议。本文供 Owner 决策。

## 结论

**Claude 已通过客户端与回调识别，悉尼的首次换码、刷新和业务读取仍未获通过。** 两个独立关口需要解决。当前托管 Supabase Auth 缺少从 OAuth 请求到签发、刷新的 MCP 资源绑定；当前 Trip.XO 运行配置仅允许已绑定的 ChatGPT Client。放开部署中的 Client 固定值之后，资源校验仍会拒绝没有正确受众的令牌。补齐签发之后，仍需要通过正规客户端准入和 App 状态绑定。直到独立账号在真实 Claude 完成授权、发现和业务读取，保持未验收状态。

**首选独立 Beta 备选方案是评估现有悉尼 Backend 内、由 Auth 负责的标准 MCP OAuth 授权模块。** Supabase 继续负责用户身份及登录，该模块负责资源绑定和 MCP 专用令牌。它会新增一个 OAuth 签发职责。即使复用同一个 Backend，也超出此前不设第二套授权服务器或 Grant 数据库的授权。启动前需 Owner 明确修订该边界。现有 Grant 数据由 Auth 统一治理，任何存储变化需要单独评审。现有 Backend Consent 页面和普通令牌代理无法独立解决资源绑定。

## 1. 实际断点和 PR #2894

| 环节 | 悉尼与发行版证据 |
| --- | --- |
| 资源发现 | 实际 MCP 元数据返回规范资源 `https://api-dev.xoery.art/mcp`、现有 Supabase 授权服务器和 `openid`。匿名工具发现返回 401 及挑战。 |
| Claude 客户端与回调 | 既有 Claude 公共客户端、正式 `https://claude.ai/api/mcp/auth_callback`、新的 PKCE S256 请求到达授权页。当次仅获得 302 和待处理授权。没有用户决策、换码或业务请求。 |
| Supabase 托管 Auth | 本轮健康检查返回 `v2.199.0`。其元数据对外提供授权码与刷新，未公布 DCR 端点或 CIMD 支持；元数据同时列出 S256 和 plain，前次 Claude 预检使用 S256。此前对同一悉尼项目的目录回读确认 `auth.sessions` 无 `resource` 字段。 |
| 资源在签发中丢失 | `v2.199.0` 源码在授权请求阶段收下资源并暂存在授权记录。标准表单换码未读取 `resource`，授权码被消费时也未把资源传到会话，签发沿用用户原受众 `authenticated`。该会话刷新缺少可恢复的资源绑定。普通账户和 OAuth Client 信息仍可有效验证。 |
| #2894 现状 | 只读 GitHub API 核实为 Open、未合并，最新正式发行版仍为 `v2.199.0`。候选修正表单和 JSON 换码的资源校验，保存会话资源，首次和刷新都签发该资源，拒绝切换到其他资源；同时将授权资源提供给授权详情。当前候选保留 `authenticated`，得到 `["authenticated", resource]`。 |
| 候选部署风险 | 本机从正式版升级实测，同号迁移会被跳过，命令成功但会话列依然缺失。给实验候选独立编号后，OAuth 测试通过。该结果不能证明未来 Hosted 上线版本、迁移或生效时间。 |

[Supabase 官方问题 #2610](https://github.com/supabase/auth/issues/2610) · [上游候选 #2894](https://github.com/supabase/auth/pull/2894) · [正式版换码源码](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go) · [正式版签发源码](https://github.com/supabase/auth/blob/v2.199.0/internal/tokens/service.go) · [项目实际实验](../ops/mcp-resource-audience-20261130/HANDOFF.md#claude-issuer-qualification--11-december-2026-nzdt)

## 2. 为什么目前 ChatGPT 能工作

悉尼安装的旧版 Auth Hook 对原有 ChatGPT Client 做了特例，将受众写成准确的 MCP URL。Managed MCP、业务 Consent 和 App 连接 Reader 也部署了该已知客户端的绑定。现有私有 ChatGPT 连接已经有真实工具和业务读写证据，授权到期后仍可能要求重新同意。

Claude 引用了同一个签发方，但使用独立的已登记 Client 和回调。旧 Hook 对这个 Client 走普通签发，Managed MCP 也有 ChatGPT Client 固定值。对 Claude 的预期拒绝由部署配置和版本源码支持。本轮没有收到真实新 Claude 账号的换码响应或原始访问令牌，不能归因于 Claude 平台自身在授权页或换码时的某个特定报错。过去有限 QA 窗口的 Claude 成功证据在关闭前使用了不同的受控配置。

新增 Claude Client 到旧 Hook 会用客户端身份推断资源。签发证据需要证明本次授权和刷新对应的资源；注册、回调、账户或当前授权列表只能证明各自的信息。现有 ChatGPT 特例应作为兼容路径管理。已合并的后续 Hook 候选把该兼容功能限制在历史默认受众，并保护已明确绑定的其他资源。

[ChatGPT 和 Claude 的实际项目证据](MCP_CONSUMER_TASK_E2E.md#claude-first-independent-account--11-december-2026-nzdt) · [历史 Claude QA](MCP_E2E_ACCEPTANCE.md#mcp-slice1--2-november-e389-claude-consumer-edit-pass-fully-closed) · [待启用的防护和 Hook](../../supabase/dev-forward/mcp-resource-token-isolation/README.md#existing-issuer-hook)

## 3. 四类约束

| 归属 | 必须满足的内容 |
| --- | --- |
| MCP OAuth 规范 | HTTP 受保护资源发现、OAuth 元数据和安全授权流。客户端在授权和令牌请求携带规范资源 URI。服务端验证访问令牌专门面向自己，并拒绝错受众、过期和无效令牌。受众证明也可来自可信的令牌检查机制。规范并不指定 JWT 数组必须只有一项。 |
| Claude | Free 允许一个自定义远程连接器。Anthropic 云端访问可达的 HTTPS MCP 服务。官方付费计划的设置步骤列出 CIMD、DCR 和自带 Client 三种 OAuth 模式，并给出正式回调。我们的预检使用已登记 Client。Free 账号的实际设置界面及完整往返仍待验证。 |
| Supabase | 托管版本执行登录和 OAuth 签发。当前版本的资源绑定缺口独立于 DCR、CIMD 和 PKCE，允许额外注册方式不能修复它。Custom Access Token Hook 可改写声明，公开输入和当前授权详情未提供带着该令牌跨换码、刷新的可验证资源关系。 |
| Trip.XO | 当前要求签名、签发方、准确单一 MCP 受众、普通 Account、Client、会话、业务 Consent 和 Trip ACL；原生连接 Reader 的 Provider 映射另行验证。单一受众是 Trip.XO 的隔离合同。兼容候选的双受众还需要防止普通 App、Data API 和 Storage 等表面接受 MCP 令牌，不能通过只修改解析器解决。 |

[MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [MCP 安全要求](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations#access-token-privilege-restriction) · [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707.html) · [Claude 官方自定义连接器](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [OpenAI 官方 OAuth 资源要求](https://developers.openai.com/plugins/build/auth) · [Supabase Hook 合同](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook)

## 4. 其他 Supabase 项目如何接入 Claude

| 来源 | 做法及证据边界 |
| --- | --- |
| Supabase 官方自建 Remote MCP 指南 | 用 Hosted Auth、正规同意页、客户端登记和用户级 RLS。例子演示令牌验证和用户会话接入。它没有展示在悉尼当前发行版中证明精确资源绑定的签发结果。 |
| FastMCP 的 SupabaseProvider | 通过 Supabase 完成 OAuth 和令牌校验。官方集成文档明确指出当前 Supabase 资源指示符限制导致集成无法确认令牌是签给这个具体资源服务的。 |
| 社区 Hosted 项目 | Supabase #2850 中，法国发票 SaaS 及另一 Edge Function 项目报告 Claude 与 ChatGPT 连接可用，并描述 DCR 的扩展限制。公开材料未展示对令牌受众的严格独立验证。Counsel 的公开提交明确记录其兼容模式及资源证明缺口。连接成功只支持客户端互通结论。 |
| 独立授权模块 | FastMCP OAuth Proxy 提供客户端和上游身份分层的实例，并给 MCP 客户端签发面向本资源的令牌。Cloudflare 有单独授权服务器和资源服务实例，Node 的 `oidc-provider` 文档支持 RFC 8707。这些是现成方案的依据，仍需核对 Trip.XO 的协议、架构与维护条件。 |
| Supabase 自己的 `mcp.supabase.com` | 管理 Supabase 项目的第一方连接器，OAuth 权限面向项目管理。它验证的是该服务的授权模式，不能用来证明我们项目自身 Auth 签发具备同一能力。 |

[Supabase 自建 MCP](https://supabase.com/docs/guides/ai-tools/byo-mcp) · [FastMCP Supabase 集成](https://gofastmcp.com/docs/integrations/supabase) · [Supabase #2850 的运营者反馈](https://github.com/supabase/auth/issues/2850) · [Counsel 可审查源码](https://github.com/shanurwan/counsel/commit/0eb287c5af8f1b393e03f6a319ee06e0cac7def2) · [FastMCP OAuth Proxy](https://gofastmcp.com/docs/servers/auth/oauth-proxy) · [Cloudflare OAuth Provider](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/authorization-server.md) · [Node OIDC Provider](https://github.com/panva/node-oidc-provider) · [Supabase 管理连接器授权](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/mcp-scoped-access)

## 5. Backend 复用范围、成本和维护

当前 Backend 接收 MCP 和正式同意请求，调用 Supabase 的授权详情、Allow／Deny、身份和 Grant 接口，并在业务 Consent 通过后绑定现有 Trip 权限。MCP 元数据明确把浏览器授权和换码交给 Supabase。现有 Consent 以已经验证受众的账号、客户端和会话为输入；拿这份 Consent 反过来证明同一令牌的受众会形成循环。纯代理式转发继续由当前 Supabase 生成相同的上游令牌。可复用的部分包括现有登录、Account ID、Consent 产品交互、同意策略、审计、ACL、批准、回执、业务处理和大部分 Native 状态 UI。

| 方案 | 工程估算与上线条件 | 长期维护 |
| --- | --- | --- |
| A · Hosted Auth 正式资源绑定 | 约 3–6 工程人日用于隔离验证、兼容与悉尼验收，另有未知供应商时间。必须确认发布版本和升级，实测新 Grant 的首次签发、刷新与撤销，并复测已有 ChatGPT。复用已准备的 Hook、保护规则和原有身份。作为低维护路径，保留并行观察。 | 低。持续跟进托管版本与现有安全合同，验证每次发行。 |
| B · 现有 Backend 加标准 MCP 授权模块，Supabase 保留为身份来源 | 约 3–5 人日做本机及隔离验证，可计入总计约 12–20 人日的安全接入和双消费端验收。现有环境部署，复用成熟 RFC 8707 库。仅在明确批准新增 MCP 签发职责后启动。 | 中至高。需负责授权请求和令牌生命周期、持久化、密钥轮换、兼容、监控和升级。无需维护 Supabase Fork。 |
| C · 已正式支持资源指示符的托管授权服务，身份仍回到 Supabase | 约 8–15 工程人日，另计供应商审查、采购和可用性。Auth0 等公开文档提供资源参数支持；必须验证当前项目的 Supabase 身份联邦和回调、现有 ChatGPT 迁移、令牌隔离与实际套餐。新增基础设施或费用仍需 Owner 决定。 | 中。框架升级部分交给供应商，增加第三方依赖、事件整合与供应商切换成本。 |
| D · Beta 保持已验收的私有 ChatGPT，Claude 保持未开放 | 约 1–2 人日用于发行基线回归和能力说明。独立新 ChatGPT 账号的私有分发仍需单独验收。若 Claude 是 Beta 必交能力，D 只适合内部里程碑。 | 低。避免临时身份和 SDK 分叉，Claude 以后按通过的 A、B 或 C 接入。 |

工程量为单人顺序估算，包含相关工程验证。真实账号配合时间、供应商排期和正式发布决定另计。

**方案 B 的信任边界。** Claude 或 ChatGPT 与现有 Backend 的专用 MCP 授权模块完成规范 OAuth；用户通过现有 Supabase 身份登录，并明确允许同一资源上的业务权限。Backend 用经验证的 Supabase 项目签发方与稳定 Account ID 对齐主体。客户端拿到的访问令牌只针对该 MCP 资源，并由 Backend OAuth 授权模块独立签发。签发、换码、轮换、撤销和状态 Reader 必须共享一套权威规则。OAuth 登录会话和业务 Consent 的关系必须可验证。Supabase 用户令牌留在正常身份边界，MCP 令牌只通过已有 Backend 业务端口受 ACL 检查。L1/L2 的操作保护和 L3 可信审批保持适用。

技术上应先证明同一已登记客户端在正常登录和批准后只取得指定资源的令牌，错误资源、错误签发方、失效 Grant、Account 切换均被拒绝，普通 App 仍可使用，旧 ChatGPT 可安全迁移或恢复。验证后再做真实 Claude 免费账号的自然语言读取，并扩展写入、回执和 Native 同步。

[Supabase 作为 OpenID Connect 身份提供者](https://supabase.com/docs/guides/auth/oauth-server) · [Auth0 资源指示配置](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)

## 6. 决策建议与本轮并行验证

若 Beta 需要 Claude，建议 Owner 决定是否批准 B 的受控技术验证。A 可并行观察，不能作为唯一发布路径。保留当前悉尼签发方与旧 ChatGPT 接入。当前证据不足以启动保护变更或引导新 Claude 用户做完整授权。

本轮未联系 Supabase Support。若决定联系，问题应聚焦现有 Hosted 项目是否有正式的首次签发与刷新资源绑定、何种上线版本和升级策略，以及是否提供另一种可验证的资源证明。

并行完成了 [#513](https://github.com/xoery83/OTR-mobile/pull/513) 的真实连接器能力映射证据，58 个工具和 103 项公布的能力参数均核对，测试连接返回同意要求。Nelson 既有本地 MCP golden 回归 4 项和 OD01 生命周期／删除仓库 10 项通过。原 Nelson 操作需要按既有回执恢复规程核对，当前没有新增 Shared DEV 业务写入、真机证据或整体通过结论。 [Nelson 续办记录](MCP_NELSON_CONTINUATION.md)
