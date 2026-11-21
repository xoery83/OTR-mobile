# Phase B integration fixes

Owner-approved scope: advisory authorization, output isolation and Flight evidence attribution. A `1d8853eb`, B baseline `4e466caa`. Shared field contract `OTR-AI-FORM-FIELDS-V2-2026-11-21.1` and existing advisory request/field names apply.

- Reuse ordinary Auth, the existing Trip editor-role check, the Core lifecycle reader's revocation-first scope, and the existing Item ACL predicate. The advice reader checks only the requested Item's ACL, family and revision. The API checks after bounded upload/decoding, before first provider dispatch. A public Search and its extraction share this decision within the bounded request.
- Validate the provider envelope before isolating malformed values, invalid source bindings and unsupported citations. Retain valid siblings with explicit partial coverage. Treat source-bound material suggestions as advisory.
- Require explicit endpoint roles and dated service evidence for automatic Flight suggestions. Record fixed failure stages. Retry is a new user action.
- Verify pre/post call counts, isolation and Flight roles with local fixtures and the captured provider sample. Keep Hosted verification, Native wiring and ordinary business Save in their existing delivery scopes.

## 修复前后调用次数

同一合成请求经过真实 HTTP handler、Supabase SDK、Core Reader 和 PG 连接实现。测试在 Fetch、PG transport 和 DeepSeek transport 边界拦截并计数，未连接 Hosted。SQL 数含每次冷 lease 的身份查询，不含连接握手。修复前以 `4e466caa` 源码复跑，Edit 需打开旧 lifecycle 选项；修复后以关闭该选项的普通 sustained Core reader 复跑。

| 成功请求                | Auth 前 → 后 | Trip REST 前 → 后 | PG lease 前 → 后 | SQL 前 → 后 | Provider 前 → 后 |
| ----------------------- | -----------: | ----------------: | ---------------: | ----------: | ---------------: |
| Form Create             |        3 → 1 |             9 → 3 |            0 → 1 |       0 → 7 |            1 → 1 |
| Form Edit               |        3 → 1 |             9 → 3 |            2 → 1 |      40 → 9 |            1 → 1 |
| Flight Create，空检索   |        3 → 1 |             9 → 3 |            0 → 1 |       0 → 7 |            1 → 1 |
| Flight Edit，空检索     |        3 → 1 |             9 → 3 |            2 → 1 |      40 → 9 |            1 → 1 |
| Flight Create，继续提取 |        4 → 1 |            12 → 3 |            0 → 1 |       0 → 7 |            2 → 2 |
| Flight Edit，继续提取   |        4 → 1 |            12 → 3 |            3 → 1 |      60 → 9 |            2 → 2 |

Create 新增的只读 lease 负责旧 Trip REST 未核对的撤权与生命周期。普通 Auth 只在入口进行；上传和解析完成后只走一次 Trip 编辑角色查询和权威 Core 读取。搜索与随后基于公开结果的提取共用本次检查。Core 读取使用已存在的 `trip_core_item_lifecycle_states` 和普通 scope predicate，使用 gateway 自身只读权限做单 Item 投影。它需要已安装的普通生命周期读接口；MCP 旗标、Consent、命令资格、业务写入和旧保存合同均不参与。隔离 PostgreSQL 17 使用仓库的 scope/lifecycle/actor 函数、RLS 和实际投影 SQL，验证了选定人 ACL 读取，以及撤权优先于仍存在的旧成员和 owner 记录。

## 输出与 Flight 回放

- 严格验证 JSON 外壳及上限，之后按对象来源、字段路径、字段类型、时间依赖及观察来源校验；保留有效兄弟和原顺序。发生隔离时返回 `PARTIAL` 与 `INVALID_PROVIDER_OUTPUT`。全部对象无效返回 502。合法完整空结果使用 `NO_MATCH`。模型字段依旧是来源绑定的建议，材料型事实未获得独立真实性证明。
- Flight 自动建议要求原始来源的完整引文具有单一航班标记、所请求的明确出发日期及正确的出发／到达字段角色。无法确认角色或日期的值保留为 `uncertainFields`。明确相反角色、来源不存在、日期冲突或无法配对的到达时刻被隔离。
- 502 等 Provider 失败可带固定 `error.stage` 值 `SEARCH`、`COMPLETION`、`JSON_PARSE`、`SCHEMA`、`EVIDENCE_PROJECTION`。原有错误码、执行状态和 requestId 继续可读。客户端保留当前 Draft，仅在用户显式重试时发送新请求。
- 使用已捕获的真实 NZ1 Search 与 Completion 离线回放，保留来源 S2 的航班号及 JFK/AKL 三个参考值，自动建议为 0。新版结果为 `PARTIAL`，反映丢弃的证据。若所有来源均无效，返回安全失败。此次无额外 Provider 请求。

## 冻结的 A/B 衔接

- 零对象保持 Draft。P3–P5 Create 复用 A 的多 Draft 宿主，每项使用自己的普通 Save。Edit 绑定原 Item/revision，其余对象保持为独立建议，待用户明确选择目标或新增；按最终模式重新应用字段允许集。
- P2 使用 A 的 Journey 与航段身份及版本合同。B 回放证明 32 个建议均保留。A 的单命令最多 31 个旧/新成员引用，超量时在任何 Save 前允许分组并保留余额。
- P3 指令仍为观察，真正写入需原入住／退房编辑资格。P4 车辆明细仅用于 Edit。P5 未知服务身份继续由 A 原 Repository 处理。字段合同无需升版。
- **Phase C 可在合成环境按此合同接线**。Hosted 仍需在 MCP Layer1 关闭时用普通账户验证 Create/Edit 的成功、异账户/撤权/隐藏或删除 Item 的拒绝、归档 Trip 拒绝和过期 revision 的 409。还需核对已装生命周期函数、gateway RLS/连接时限，及 A 的 Journey 守卫、原收据、独立读回与冷恢复。Hosted 联合端到端仍为 `CLOUD_PENDING`。

最终回归通过 14 个定向套件共 280 项测试，涵盖权限、旧 Core 和 Flight 路径、错误隔离、引文角色和实际 HTTP 启动限值。TypeScript、两个 Backend 构建、UI guard 和定向 lint/格式检查通过。
