# AI Form 共同产品决策与执行边界

版本：`OTR-AI-FORM-OWNER-2026-11-21.1`。状态：Owner 已明确的共同设计方向；本次仅整理并提交文档，**没有启动功能开发或授权 Shared DEV 部署**。

权威来源：2026-11-21 Owner《OTR AI Form — Shared Design Baseline Preparation》最新指令；以及本目录逐字保留的四份同日 V2 审计/设计原文。阅读顺序、来源校验与共同字段合同见 [README](README.md) 和 [FIELD_CONTRACT](FIELD_CONTRACT.md)。本文件将最新指令完整写入仓库，新 Agent 无需继承聊天。

## 更新 · 2026-12-02 NZDT

[Owner Decision Register](../../beta/BETA_DECISIONS.md#ai-使用计量及-shared-dev-验收--owner-decision--2026-12-02-nzdt)
覆盖本文件历史执行限制。Shared DEV 正常注册账号默认经普通入口使用已批准 AI，
正常验收可必要地真实调用 Provider。移除专项管理员、账号或 Trip 预算、白名单、
限时窗口和逐次额度审批。保留平台成本保护、实际计量和原 Task 恢复。
Beta／Production 按 Account 应用统一政策，商业套餐与具体计费参数留待后续决定。

## 已确定的产品原则

| ID    | Owner 决策                                                  | 明确含义                                                                                                                                                     |
| ----- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OD-01 | P1 Plan、P6 Activity 不做 AI Form                           | 不向这两类增加 AI Form 入口或消费者；不改变其普通手动功能，也不改变独立 Universal Import/MCP 的支持范围                                                      |
| OD-02 | P2 Flight、P3 Stay、P4 Rental、P5 Transport 做 AI Form      | 分别使用真实 Create/Edit 字段合同；不能先定 AI schema 再反向改表单                                                                                           |
| OD-03 | 同类型多对象能力必须保留                                    | 多 Flight Segment、多 Stay、多 Rental、多 Transport 均保留独立对象、编辑与普通 Save 能力；不降成只选一项、不静默丢弃其他对象                                 |
| OD-04 | 开发 Phase A 先实现不依赖 AI 的 Manual Multi-Object         | Client 和 Backend 一起交付；处理手动多对象身份、字段、保存、读取、冲突及恢复。没有 Provider 是正常手动功能，不是演示占位                                     |
| OD-05 | 开发 Phase B 独立实现 DeepSeek Provider 输入输出            | 仅 Backend；不修改 Client，不实现 Draft 回填或正式 Item Save，不借机接入 Import 业务编排                                                                     |
| OD-06 | 开发 Phase C 在 A/B 完成后实现 Draft 回填和 Documents 关联  | 集成已经交付的手动多对象与 Provider 合同；普通 Save 仍是业务写入入口                                                                                         |
| OD-07 | Flight 查询由用户明确点击触发                               | 航班号、出发日期和必要上下文构造文本查询；不保留 Create debounce 自动出站，不重新提问是否要自动查询                                                          |
| OD-08 | AI Form 与 Import V3 仅共享必要 Provider 基础设施           | 可复用薄 HTTPS、密钥、材料处理、响应校验等；不共享 Import Task/Wake/Review/Candidate/Save 业务流程；Universal Import V3 和 MCP 保持独立                      |
| OD-09 | AI 扫描原件进入 TripItem Documents，Beta 允许仅本地持久存储 | **不是只在会话保留、Save 后丢弃来源**。Phase C 要形成与正确 TripItem 的 Documents 关联及可核验的本地原件持久读取；不强制云端原件上传，也不自动赋予他人访问权 |
| OD-10 | Beta 不实施商业 Token 计费和配额门禁                        | 保留认证、对象/Trip 权限、服务端密钥保护、固定 Provider 目的地、输入输出/解码上限、超时及基本防滥用。基础资源保护不是商业套餐或过期 QA 授权仪式              |

继续保留 V2 的产品原则：可靠空白自动填 Draft；已有输入与明确 Clear 不静默覆盖；真实冲突集中一次确认；用户可检查、修改和撤销；AI 不直接创建正式 Item；Save 前 Cancel 不产生 Item；Save 已提交后的关闭不删除已提交 Item；Booking/Journey/Segment/Ticket/Person/参与者/可见性/费用各自独立，不制造未知数据或权限。

## 开发分线与交付顺序

| 开发线                      | 独立范围                                                                                                         | 不属于该线                                                                       | 最低闭环                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Phase A Manual Multi-Object | P2–P5 当前手动 Create/Edit 多对象；Client + Backend；复用普通 Repository/Core Save、receipt、readback、恢复      | Provider 调用、AI 结果回填、Phase C 的扫描材料关联集成                           | 实际手动多对象可以检查/修改/保存/重开；对象不合并、不丢失、不重复创建；局部失败保持原操作；P2 显式 Journey 分组仍是已批准需求 |
| Phase B Provider Backend    | Flight Search 与 AI Form 材料的薄 Backend 输入输出、必要预处理、错误/来源/未知结果；遵循同一字段合同             | Client/UI、正式 TripItem Save、Import 编排、Phase C 回填与 Documents UI/关联集成 | 明确请求/响应、调用次数与错误语义；可由合同 fixture 独立验证；向 A/C 返回实际字段，不自选 Item/Person/Booking 身份            |
| Phase C Draft + Documents   | A/B 完成后：当前 Draft 回填、一次冲突处理、撤销、多对象映射、普通 Save 下原件持久与 TripItem Documents 关联/读取 | 新 AI Save、重复业务队列、借用 Import Review                                     | 正确对象与 Documents 关联，Beta 本地原件冷启动可读；保存/关联各自状态与失败恢复真实可见                                       |

本指令要求先准备共同基线，不等于当前 Agent 可以开始以上开发。后续各线从同一文档 commit 出发，按各自明确任务实施；部署、真实 Provider/DEV 操作、受保护 schema/权限变更、Main 集成继续遵守既有授权边界。Native 是统一 Beta/主线集成协调方，本次不自行合入或推送 Main。

V2 原文的“Phase A/B/C”是**字段审计 / 调用设计 / 回填设计**，与本表的**开发分线 A/B/C**不同。原文的“未授权实施”描述当时交付状态；本次仍只有文档授权。将来具体开发任务决定其授权，不能用旧状态永久阻止已授权开发，也不能用设计批准自行启动开发。

## 与四份原文冲突时的处理

优先级：最新 Owner 明确指令 → 本文件对该指令的整理 → 共同字段合同的冻结与变更流程 → V2 原文中的技术建议/历史事实。若本文件整理有误，以 Owner 原指令为准并修正文档；不得默改历史原文。

| 原文位置                                              | 最新解释 / 覆盖                                                                                                                                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_FORM_DRAFT_POPULATION_DESIGN.md` C8；输出合同 A13 | “Save 后是否长期关联来源”已经由 OD-09 回答，不再是 Owner 待决定问题；“只保存会话来源/未保存为附件”的推荐不能作为 Phase C 完成方案                                                                                |
| 回填设计 C3/C5；输出合同 A13 中未写入观察与来源       | 无现有持久字段的结构化观察不暗写业务字段；**扫描原件本身**仍需按 OD-09 持久并关联。未写入某字段不能成为丢弃原件的理由                                                                                            |
| 回填设计 C4/C9；字段矩阵 A7                           | 多对象、P2 持久分组是必须保留的产品要求。历史 `BLOCKED_BY_OWNING_INTERFACE` 是待交付接口，不是批准削减范围。开发 A 必须追踪并补齐 Client/Backend owning delta，不自行猜新表，也不把独立保存几段称为 Journey 完成 |
| 调用方案 B1/B3/B8；输出合同 A12                       | 薄 Provider 基础设施可共享；新路由/DTO命名、旧代码最小拆分等仍是技术建议，不是已部署接口，不授权修改 Client 或 Import/MCP 业务                                                                                   |
| 调用方案 B5/B6/B7                                     | 文件数/字节数/超时/并发/节流数、进程内缓存TTL、重试策略等是待验证的工程初值；不是批准的永久产品上限、商业 quota 或跨进程 exactly-once 保证                                                                       |
| 四份原文开头及阶段末尾                                | `3e57da8a`、264测试/3失败等为历史审计来源，不等于本次最新代码基线或当前质量结论。新基线见 README；旧真实请求/receipt/UNKNOWN 不能改写为新协议                                                                    |

## 不在本次资料任务内

不修改产品代码、现有业务文档的全局历史、数据库/migration、Provider 配置或部署。原始四文档不加注释、不重排或格式化；最新决策与解释全部旁置于本文件、README 和 FIELD_CONTRACT。

新 Agent 发现合同不一致时先定位字段的 Manual Form/Repository/Serializer/Backend 路径；修正最小共同合同并让两线使用同一新版本。不得自行以模型偏好增加字段、删掉多对象、引入商业 gate 或复制 Import 业务状态机。
