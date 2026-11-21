# Phase C Draft 回填与普通保存设计

基线：2026-11-21（NZDT），GitHub remote Main `3e57da8af74928fb908021a7d73377015b8a33fa`，由 GitHub connector 核对后，以同一 Git object 的独立 archive 审计。只读产品/代码审计及设计；不修改产品源码、主线文档、数据库、Shared DEV、Native Beta 工作树或 Git refs。文中“建议”均待 Owner 审核，不构成实施授权。V2 明确覆盖前轮“复用 V3 业务流程”的建议：AI Form 仅 P2–P5，Universal Import V3、MCP 独立。

## C1 完整体验

P2–P5各自的Create/Edit顶部保留一个Assist入口，使用当前canonical UiFormRow/SheetHeader/输入与Picker；Flight额外在航班号/日期后有明确“查询”按钮。P1/P6不新增入口，Universal Import V3/MCP入口、业务状态与Save不变。

用户选Camera/Photos/Files或粘贴文本→同一轻量选材区检查材料→一次Analyze→回到当前表单，可靠空白自动填入。单材料可在清楚表达“选择并分析”的操作后直接开始；多材料/文本用一次Analyze汇总，避免选材后再开第二种“扫描批准”。请求中可继续改非保存锁定的字段；晚到建议只填仍允许的值。材料失败、离线或能力不可用时表单始终可手动编辑。

单对象成功后不进入独立Review屏：表单显示“已填入x项”与一次撤销、受影响字段轻量标记；有冲突时集中一个inline区域，默认保留现值，可一次选择需要替换的项再Apply。用户需要区分差异时可逐项切换，但**不是每个空白字段必点Adopt**。最终只有现有Header Save。

样式与术语遵循[docs/architecture/ui-foundation.md:1](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/architecture/ui-foundation.md#L1)、[docs/architecture/OTR_TERMINOLOGY_GLOSSARY.md:1](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/architecture/OTR_TERMINOLOGY_GLOSSARY.md#L1)；来源/用户文本不翻译，状态文案本地化，44pt target、VoiceOver、Dynamic Type、明暗主题。这里是设计稿，不生成UI源码或截图伪装Native已验收。

## C2 逐字段回填与撤销规则

| 当前字段状态                               | 新建议               | 行为                                                                                     |
| ------------------------------------------ | -------------------- | ---------------------------------------------------------------------------------------- |
| 真正空白且未编辑/清除                      | 有支持且通过字段校验 | 直接填Draft；标记为本轮AI变更                                                            |
| 未触碰的上下文默认，如Day日期、P5默认TRAIN | 明确不同且语义一致   | 可自动用材料事实替换，仍显示marker/Undo；必须记录default来源，不能靠值相等猜是否用户输入 |
| 已有用户值，包括打开Edit读出的值           | 相同                 | 无操作、无需review                                                                       |
| 已有用户值                                 | 不同                 | 原值保留；汇总冲突供一次确认，不能silent overwrite                                       |
| 用户明确Clear                              | 任何非空建议         | 保持空；仅在明确选择替换时填写                                                           |
| 分析期间用户改动过（包括改后改回同字节）   | 旧建议               | 不自动写；每字段edit epoch保留人为所有权，不只比较字符串                                 |
| Unknown/uncertain/unsupported/missing      | 可能存在值或无值     | 不自动写；保留来源/观察/必要问题，不把null当clear                                        |
| 仍未满足必填项                             | 部分可靠值           | 先填可靠部分，正常Form显示剩余必填，不重复“资料不完整批准”                               |

一次回填记录最薄的patch：fieldPath、before、after、field edit epoch、batch marker。共享一个纯merge函数/规则，P类型给实际允许字段与成组规则；不建立新通用状态机。Nested P4 rentalDetails按叶子合并，不能覆盖整个对象清空未出现的值。只保留当前会话需要的Undo；用户后续修改过的字段Undo不动，其他本轮仍由AI拥有的值还原。连动字段与旧control状态（如P2自动arrival、P4同地开关）一起撤销。用户可再Analyze；新扫描不重置dirty/clear标记。

继续保留Account/Trip/Form/Item身份、Account generation与原Edit baseRevision；绑定改变丢弃整份结果。一般notes编辑不使整个有效结果失效。普通Save开始后表单已有immutable firstAttempt/frozen规则接管，禁止AI late结果改已提交payload。

[src/features/day-feed/ManualFlightForm.tsx:36](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/ManualFlightForm.tsx#L36) [src/features/day-feed/P3StayEditor.tsx:152](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P3StayEditor.tsx#L152) [src/features/day-feed/P4RentalEditor.tsx:130](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P4RentalEditor.tsx#L130) [src/features/day-feed/P5TransportEditor.tsx:129](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P5TransportEditor.tsx#L129) [src/data/repositories/manualPlanRepository.ts:748](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L748) [src/data/repositories/localManualFlightRepository.ts:227](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/localManualFlightRepository.ts#L227)

## C3 每类单对象Create/Edit流程

| P类 | Create                                                                                                                                                       | Edit及特殊依赖                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2  | 支持number+date后查询，或材料直接提取；单段既有详细端点可展开自动补空；材料没有number时保留其他Draft值并提示现有Save最低项未满足，不能发明编号               | 同一已打开Item为目标；不把marketing/operating混改。airport/本地date/time/zone是耦合组，真实冲突一次review；目录zone冲突只hold相关组。材料明确arrivalDate时停止UI按clock推次日；国际日期线不简单强制arrival本地日期≥departure |
| P3  | 名称/地址/入住退房日期/可选计划clock/notes自动补可用空白；允许入住窗口、contact、room作为未写入观察，Create不能偷偷填instruction                             | 同Create；只有当前instruction editable才提出replacement；多chain/source readonly不覆盖。计划入住时间和permitted checkin/from/until不同，不能用“17:00后入住”推用户计划17:00                                                   |
| P4  | 名称、取还完整元组、notes；不改hidden participation。供应商/车型/牌照Create不暴露，保持未写入观察                                                            | 现有Edit的supplier/reservedCategory/actualVehicleModel/verifiedPlate可补/集中冲突；实际车型和预订类别分开。若新材料还车地不同，不能被sameReturnLocation复制覆盖；用户已明确选“同地”则纳入一次冲突确认                        |
| P5  | 类型/名称/出发最低字段、独立可缺arrival、notes；六种支持type，材料没有type不冒充推断默认TRAIN；明确但当前不支持的type保留对象及owning缺口，不默认当TRAIN保存 | 同样字段；保留既有service/zone/annotation/operational事实；AI只改UI实际能写部分。arrival clock无date是现有允许状态，不增加AI专属阻断；平台/pier/boarding不写进departureLocation                                              |

所有模式：Participant selector继续现有默认与用户选择；源姓名只观察/辅助人工核对，不能自动改人员集合或分享ACL。补值的title/location是用户可审阅建议，不制造accepted Place/Source证明。若某目标当前普通Edit不能合法保存（如受保护temporal改动），显示准确的owning限制，保留草稿与其他可保存改变，不用更多Adopt按钮假装获得权力。

Phase A表列出的B/H扩展信息显示在同Form轻量“识别到但尚未写入”区，可看材料/复制文本；不默认放Notes、不默认上传附件。没有持久路径就明确Save不会包含它。用户主动把文字录入Notes是普通文字编辑，不声称完成contact/room/operational结构化同步。

## C4 同类型多对象必须保留

**不把N对象降成“选一个，其余不管”。** 最小宿主是在当前Create/Edit会话里保有N份现有Repository Draft与对应字段、dirty/clear/undo状态；只复用原Editor的字段内容与Save函数，不为每个对象创建新的AI Task或Review。P2按批准设计垂直显示所有段；P3/P4/P5可用简洁对象切换/展开块，每个对象能检查、修改、移除草稿。不能仅靠前轮P3的`chosen`索引反复覆盖一个Draft。

### Create多对象

1. 识别结果按源对象独立列出；一次选择需保留的对象，默认保留全部有用同类对象；相同名称/PNR/日期不自动合并。若不完整仍保留草稿，不能只剩第一项。
2. 每对象创建既有Repository draft identity；此步骤本身不产生正式Item。每对象按C2回填。多车共享booking ref仍为不同Rental。
3. 用户可正常编辑全部对象、跳过或移除尚未保存的Draft。缺必填对象可选择本次不提交并明确留下；这是一处对象选择/冲突处理，不是另开业务审批层。
4. 顶部仍为普通Save（可附“3项”计数）。宿主依次调用各对象原Repository.save；不将N个target塞进只支持一个Item的commitManualBatch，也不在UI直接写SQLite。
5. 明确每对象已本地提交/待同步/失败；已提交者记录原Item/operation，失败后只重试原对象原不可变意图。不存在file-wide全成或全删承诺；不会为失败对象重新Create已成功对象。

### Edit多对象

当前打开的Item是主目标，**不是模型指派的目标**。材料多个对象时，将匹配对象填当前Draft；真正不清楚时一次选择。其他对象保留在同一工作区，可明确“新增为独立对象”或选择当前授权已有对象；仅在选择已有目标时加载那个原Repository Edit draft/revision。同名或同booking reference不自动update。P2 Edit Journey必须能加载既有分组所有段，不能把单Item Edit伪装成Journey Edit。

### P2 GAP-03不能隐藏

当前明确缺少durable Journey身份/成员/顺序的手动写读合同；表单多行被SavePlan阻断。建议衔接：各Segment继续原普通Save，Core提供原GAP-03所要求的最小持久有序分组接口与读回，由**同一次普通Save**的宿主按其owning合同提交；grouping操作也必须有既有owning幂等/版本/权限与恢复。若已有跨工作树已验收接口，实施时只按exact contract接入，否则由Core补最小delta，不能本项目猜新Journey表。

本轮未发现该接口，故**完整P2多段Journey保存＝BLOCKED_BY_OWNING_INTERFACE**。可以完成所有N段建议与编辑设计，但不能宣称顺序独立保存几段就完成approved Journey。也不要求Owner重新批准“是否需要多对象”；需求已定。费用仍按真实Booking处理，AI不创建并行Booking/Expense/Ticket。

其他P3/P4/P5多对象顺序普通Save可从当前单对象API组合，但**尚未实现**；无需新AI队列/库，不保证跨对象原子rollback。原存储层不支持的原子性不能写成UI假承诺。

[src/features/day-feed/manualFlightFormFields.ts:108](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L108) [src/data/repositories/tripCoreV2Repository.ts:1718](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/tripCoreV2Repository.ts#L1718) [docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md:4](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md#L4)；GAP-03原件见[Core补充包](/Users/xoery/Downloads/OTR_FORM_PART1_CORE_DELTA_V1.zip)。

## C5 Save、Cancel、退出与错误恢复

| 时点                            | 行为与持久结果                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Analyze前取消选材               | 释放本会话临时材料，无调用，无Item                                                                                         |
| Analyze中取消/关表单            | abort请求并封住late apply；provider可能仍在执行，不能声称零费用；无Item                                                    |
| 已回填，尚未Save                | 用户可编辑/Undo；Cancel用既有unsaved guard丢Draft。已有Item不被修改                                                        |
| 多对象只查看或选择对象          | 不创建/合并/删除正式Item                                                                                                   |
| Header Save本地事务尚未提交失败 | 保留可理解错误和原firstAttempt，按原Repository retry；无伪造保存成功                                                       |
| 一项或数项已本地提交            | 进入现有同步队列，关闭不撤销它们；剩余未提交Draft可丢弃。提示“部分已保存”，不能把Cancel表述成回滚已提交Item                |
| Cloud结果不明/断网              | 继续原operation读receipt/恢复，不能重跑AI/换Item ID当恢复                                                                  |
| Cloud CAS/权限冲突              | 现有业务冲突处理与最新版读回；不静默rebase，AI不获得force write                                                            |
| App进程重启                     | 已提交Item/原队列按现有恢复；尚未保存的AI Draft/未写入观察没有现有全局durable contract，不承诺恢复。不为本阶段顺手建草稿DB |

“Cancel不产生正式Item”在Save前严格成立；Save已提交后Cancel只放弃尚未提交的剩余草稿，不删除真实业务。这个边界要在多对象局部成功界面清楚表达，不能用补偿删除制造表面原子性。

## C6 最小UI与可移除代码

| 当前代码/层                                                                     | 新体验中的处理                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `FlightEnrichmentAction` Create600ms自动效果                                    | 移除新入口的自动出站，Owner已明确点击；不用再问trigger选择                                       |
| `FlightEnrichmentAction` 每项ADOPT按钮、完整重复source块                        | 安全空白一次patch；一个变更摘要、expandable来源；真正冲突汇总review                              |
| `SyntheticFormScan` `selected:{}`、逐字段Keep/Use→Apply                         | 不用于新正常AI Form回填；只保留必要字段选择，空白无需逐项批准                                    |
| `confirmStayTarget`每次Edit都要再确认                                           | 打开的Edit目标已绑定，不要求重复确认；多对象/真实身份歧义仍需一次决定                            |
| P3 `createDefaultUniversalP3SourceInterpreter`、`universalP3FormInterpretation` | 新材料请求不走Source/Capture/continuous Task或locator adapter；旧会话/UNKNOWN原路保留            |
| P2/P4/P5未接通chooser                                                           | 接入新短请求后只呈现实际可用输入；不能把disabled chooser称为已支持                               |
| `createFlightEnrichmentService`旧复杂usage/price/entitlement gate               | Beta新路径只保留B的Auth/key/limits/timeout/基础限速；不删除旧accounting/receipts或修改Import/MCP |
| `commitManualBatch`与正常Repository/save/worker                                 | 全保留；不是需移除的AI复杂层                                                                     |

[src/features/day-feed/FlightEnrichmentAction.tsx:241](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/FlightEnrichmentAction.tsx#L241) [src/features/day-feed/FlightEnrichmentAction.tsx:35](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/FlightEnrichmentAction.tsx#L35) [src/features/day-feed/SyntheticFormScan.tsx:142](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/SyntheticFormScan.tsx#L142) [src/features/day-feed/SyntheticFormScan.tsx:52](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/SyntheticFormScan.tsx#L52) [src/data/operations/defaultUniversalP3SourceInterpreter.ts:25](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/operations/defaultUniversalP3SourceInterpreter.ts#L25) [src/data/operations/universalP3FormInterpretation.ts:27](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/operations/universalP3FormInterpretation.ts#L27) [backend/src/flight-enrichment/service.ts:148](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/backend/src/flight-enrichment/service.ts#L148) [src/data/repositories/tripCoreV2Repository.ts:1718](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/tripCoreV2Repository.ts#L1718)

## C7 业务与安全不可删

- Item、Booking、Journey、Segment、Ticket、Participant、Person、可见性与费用归属各自独立；AI不制造成员/出票/付款/已访问等事实。
- 日期、clock、zone和端点角色保留；不把通用schedule当特定日航班、不从手机时区制造instant。
- 原有输入、明确清除、readonly/protected字段、旧目标revision和Account隔离保留；Late回调不得写新Form。
- 正常Save才写正式Item；不可变operation/receipt、独立readback与恢复保留；局部成功不自动删。
- 密钥只在Backend，用户主动材料提交，固定provider目的地/受限解码/输入输出上限/超时/基本反滥用；日志不留私密材料。
- Beta商业token计费/复杂quota与旧QA gate不进入新请求；这是Owner已定方向，不是实施者需重新请示的产品选择。

## C8 真实Owner问题与owning delta

**只有一个新的产品问题需要明确：正常Save后，本次AI来源材料是否必须长期保留并能从Item打开？**

推荐：当前项目先把来源完整保留在当前Form会话用于检查，普通Save只保存已有字段；界面明确“未保存为附件”。如果Owner要求长期可打开，则设计补充应复用实际Document/原件与Item关联owning接口，在同一个普通Save下跟踪独立关联结果，**仍不复用Import Review/Task/Save**。这会增加现有ManualForm尚未接通的资料关联范围，需要确定离线寿命、访问与隐私；不能隐式上传或假装已保存。

以下不是待Owner重新选择的产品需求：多对象（已批准必须保留）、Flight点击触发（V2已定）、P1/P6排除（V2已定）、不使用Import业务编排（V2已定）、无需商业token/quota（V2已定）。P2分组接口是Core owning交付缺口；P3/P5失败是实现/资格修复；扫描PDF raster是必要技术增量。均不能伪装成产品范围限制或再发一轮无意义批准题。

## C9 数据路径、验证与最终Gate

1. **Data Ownership**：输入原件Local-private；表单、AI结果、来源索引和未写入观察Draft/Transient；普通Item字段Cloud-shared；历史队列/receipt沿原owning合同。
2. **Local Storage**：不加AI DB/Queue；已提交字段继续现有Repository/SQLite；如Owner要求持久附件再给确切接口delta，不隐式扩大。
3. **Sync/Backend Contract**：B两个薄advisory入口；普通P2 authored与P3–P5命令、ACL、immutable receipts保持；P2 grouping真实端口单列，不凭草稿成功宣称Cloud。
4. **Conflict/Offline**：dirty/clear/readonly保护、成组冲突一次确认、原操作回读、旧客户端/旧UNKNOWN不转换；offline manual可用。
5. **L1/L2/L3**：L1四种表单Create/Edit/材料/冲突/Undo/多对象/Cancel/已保存冷恢复；L2逐字段与serializer/版本/角色/权限/部分成功/replay/旧合同测试；L3按授权实测Search/Vision/材料类型→普通Save→原SERVER_ACCEPTED→独立SERVER_VERIFIED→客户端恢复，扩展新路径不借旧receipt外推。
6. **Remaining Integration Delta**：Native owns表单宿主/字段merge，Backend owns薄Provider与材料处理，Core ownsP2分组和普通Save资格；存既有Beta Tracker，实施获批后再更新，不建立新管理系统。本轮未修改Beta Tracker/current-state以保持隔离。

基线12套件264 tests中261 PASS/3 FAIL，单独重跑仍同3失败（详见A）。没有新增代码、migration、部署、设备安装或真实Provider/DEV写入。**A/B/C均为DESIGN_REVIEW_READY，Owner尚未审核，IMPLEMENTATION_NOT_AUTHORIZED。** P2多对象完整保存明确BLOCKED_BY_OWNING_INTERFACE，P3混合指令/P5部分Edit有基线测试风险；不将这些标为功能READY。

Owner审核三份阶段合同后，才可另行授权具体实施。现在停止在设计交付。
