# 两条开发线的共同字段合同

共同字段合同 ID：**`OTR-AI-FORM-FIELDS-V2-2026-11-21.1`**。

这是冻结的**设计输入版本**，不是已安装 API/schema 版本，也不是新业务数据库版本。Phase A（Manual Multi-Object Client + Backend）与 Phase B（Provider Backend）必须同时记录并使用该 ID；各自的分支不能从不同字段稿启动。

## 组成与来源

1. [OWNER_DECISIONS](OWNER_DECISIONS.md) `OTR-AI-FORM-OWNER-2026-11-21.1`：最新范围、开发顺序、原件 Documents 与安全原则；冲突时优先。
2. [P2–P5 Manual Form Field Matrix](P2_P5_MANUAL_FORM_FIELD_MATRIX.md) A2–A6：逐字段 Create/Edit、必填/可选/默认、持久化位置与不可写信息；A7 为必须保留的多对象/分组语义。
3. [AI Output Contract Proposal](P2_P5_AI_OUTPUT_CONTRACT_PROPOSAL.md) A9–A12：模型结果对应现有 Draft 字段的最小允许集合与未知/来源规则。其 JSON、枚举、限额与 API 命名是建议；不能冒充当前 wire。
4. 两份材料源自 2026-11-21 V2 package，原始代码审计 SHA `3e57da8af74928fb908021a7d73377015b8a33fa`；原始文件 SHA-256 见 [README](README.md)。本次固定代码父基线 `31e20eefa701f33c43498e03ebaa35f7caa94df8`，相关表单/保存/Provider 源码在这两个 SHA 间无差异；不是重新做全仓审计。

字段名称、类型与持久能力首先来自真实 Manual Form/Repository/正式 Save，Provider contract 只能映射它。原始 `otr.form-assist/1` 是输出提案标记；此设计合同 ID 不自动注册或启用它。

## 两条线必须一致的最小事实

| P 类 | 对齐要求                                                                                                                                                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2   | 单段 number + departure local date；两个端点的 code/name/terminal/local date/time/zone；participation 仍由普通 selector。多 Segment 和显式有序 Journey 不降级；authored 字段不等于 qualified Flight/机场/Booking/Ticket                     |
| P3   | title/location、check-in/out 日期、可选计划 clock、description、participation；Edit 指令仅在 existing eligibility 下修改。允许入住窗口不同于用户计划 clock；hidden stayDetails 与 room/contact 的现状和缺口按矩阵，不因模型能识别就隐藏写入 |
| P4   | title、取还日期/时间/地点、description；现有 Edit 才暴露 supplier/reservedCategory/actualVehicleModel/verifiedPlate；hidden orSimilar/participation 不暗改。同一 Booking 的不同车辆不能去重合并                                             |
| P5   | type/title、departure 最低项、独立可缺的 arrival date/time/place、description/participation；当前可保存六 type 与历史批准更宽范围的差异明确保留，不硬转为错误类型。现有 operator/service/annotations/operational facts 在普通编辑中不被清空 |

当前字段 snapshot 是共同起点，**不是把现有未实现能力冻结成永久限制**。A 若为已批准多对象或必需 Manual 能力补充字段/接口，应先写出字段→普通 Save→读回的最小 delta，更新共同版本，B 同步采纳后再改输出。B 不得因模型输出格式反向强迫 A 改表单。

## Phase A 实现增量

手动航程新增 owning 接口 `SET_FLIGHT_JOURNEY`，独立保存有序 Flight Item ID。原 P2–P5 表单字段及 Provider 映射继续使用 `OTR-AI-FORM-FIELDS-V2-2026-11-21.1`。P5 采用已存在的 UNKNOWN 服务身份格式。具体版本及读回见[Phase A 手动合同](PHASE_A_MANUAL_CONTRACT.md)。

## 输出与保存的边界

- Provider 输出仅是当前 family 的临时对象与字段建议，不携带 canonical Item/Person/Booking 写入权；未知字段省略，model-null 不代表用户清除。
- Create/Edit 允许集、protected/readonly 字段、字段角色和实际保存范围必须明确；不在本阶段偷偷做全模式字段统一。
- 无字段路径的信息保留为可审阅观察；原件按照 OWNER OD-09 在 Phase C 进入 TripItem Documents，Beta 可仅本地持久。结构化字段未保存与原件是否保存是两件事。
- API endpoint、DTO 外壳、实现文件命名、默认 limits/timeout、瞬态去重方式仍可最小调整，但不能改变以上产品语义或引入 Import 编排。
- 原有 pending operations、旧客户端和旧 UNKNOWN 不自动升级/重发；普通业务 Save 仍使用原 Repository/queue/receipt/recovery，不新增 AI Save。

## 共同基线与变更办法

两线从**包含本目录首次完整提交的同一个 Git commit**创建；交付时给出该完整 SHA。该 commit 的父 SHA 是代码快照，不是包含设计资料的共同开发起点。若 Native 先把文档整合到更新 Main，两线应共同切换到同一个含本提交的确切 Main SHA，不能一条线仍基于旧快照。

字段合同变化先更新本文件中的版本与 delta，明确影响的四文档章节、Manual serializer/Backend DTO 和双方消费者；两线共同采用新版本。保持四份历史原文 byte-exact；补充 delta 旁置并引用，不回写审计历史。精确 API/样例可在后续已授权交付中成为新的实现合同，须明确其与本版本的映射。

本次仅固定共同资料，不创建开发分支、不启动 Agent、不部署、不调用真实 Provider。
