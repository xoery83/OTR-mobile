# P2–P5 Manual Form 字段与保存合同审计

基线：2026-11-21（NZDT），GitHub remote Main `3e57da8af74928fb908021a7d73377015b8a33fa`，由 GitHub connector 核对后，以同一 Git object 的独立 archive 审计。只读产品/代码审计及设计；不修改产品源码、主线文档、数据库、Shared DEV、Native Beta 工作树或 Git refs。文中“建议”均待 Owner 审核，不构成实施授权。V2 明确覆盖前轮“复用 V3 业务流程”的建议：AI Form 仅 P2–P5，Universal Import V3、MCP 独立。

## A0 结论与状态口径

必须从真实表单出发：P2 有完整单航段字段和正式 authored 保存消费者；P3 有单 Stay 的基础字段与条件性 Edit 指令；P4 Create 基础字段、Edit 额外车辆明细；P5 单 Segment 的六种交通类型和独立起终点。**没有一个现有手动表单已经实现完整的同类型多对象保存工作区。** P2 虽有多行 UI，SavePlan 仍明确拒绝多段。不能用 AI Schema 假装这些 UI/保存缺口已解决。

状态：**S**＝UI→现有 Repository→正式命令已接通（仍受正常身份/目标资格限制，非所有场景 Cloud E2E PASS）；**U**＝UI 存在但对应功能未接通；**B**＝Backend/领域合同或 Repository 支持，当前 UI 未暴露；**H**＝历史已批准但当前未实现；**N**＝没有找到已批准的字段语义，新增需 Owner 决定。B/H 可重叠，分别表示技术路径与产品意图。空白默认与 Picker 初始显示值必须区分。本轮没有建议新增永久业务字段；尚未定义的永久AI来源保存语义归N类，见Phase C的Owner问题，不伪装成现有能力。

最新 Main handoff 已记录 Build25/26 的 P2 Sparse Create/Edit/冷恢复及 P3/P4/P5 原始人工操作服务端读回；这更新了第一轮审计中 P2 正式消费者未开通的旧结论。但不能外推为全部端点、指令、多对象或 AI 路径通过。[docs/CURRENT_IMPLEMENTATION_STATE.md:1](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/CURRENT_IMPLEMENTATION_STATE.md#L1)

## A1 公共保存与存储路径

未保存表单主要是组件状态、ref 与 Repository WeakMap 绑定；**不存在可泛称为“可冷恢复”的持久 AI Draft 库**。Guest P3 的特定 lease 也不等于正常账户所有表单跨进程恢复。表单 Save 后才进入持久业务路径。

| 保存层          | 实际路径及责任                                                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2              | `ManualFlightForm.save`→`sparseFlightSavePlan`→`localManualFlightRepository.save`；FORMAL_MANUAL draft 走 `manualFlightFormalPersistence`，否则保留已有 LOCAL_MANUAL journal 路径。不能把本地 receipt 当云端 receipt |
| P3/P4           | Editor→`manualStayRepository`/`manualRentalRepository`→`manualPlanRepository.createManualItemRepository("P3"/"P4")`→`core.commitManualBatch`                                                                         |
| P5              | Editor→`manualTransportRepository.save`→`core.commitManualBatch`                                                                                                                                                     |
| SQLite 持久意图 | `trip_core_pending_intents.canonical_intent_text`、base vector/digest；既有 `sync_operations` 中 TRIP_CORE_V2 / CORE_V2_COMMAND；Account/Trip 隔离。业务缓存是 `trip_core_<领域表名>`，不是 Form 自己写业务表        |
| 云端            | 既有 worker→`POST /v2/trips/:tripId/core/commands`，同 operation 的 `GET .../operations/:operationId`；Backend 正式 Core writer/DTO/权限→Supabase 对应领域表；immutable receipt→独立 readback→原子缓存与队列恢复     |
| 原件与来源      | 当前普通 Save 不自动为 AI 材料建立 Document/Item 关联；有资料不等于已关联附件、Ticket、Booking 或已分享原件                                                                                                          |

[src/data/repositories/localManualFlightRepository.ts:227](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/localManualFlightRepository.ts#L227) [src/data/repositories/manualFlightFormalPersistence.ts:470](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualFlightFormalPersistence.ts#L470) [src/data/repositories/manualPlanRepository.ts:748](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L748) [src/data/repositories/manualTransportRepository.ts:283](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L283) [src/data/repositories/tripCoreV2Repository.ts:1718](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/tripCoreV2Repository.ts#L1718) [src/data/repositories/tripCoreV2Repository.ts:694](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/tripCoreV2Repository.ts#L694) [src/data/api/tripCoreV2Transport.ts:382](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/api/tripCoreV2Transport.ts#L382) [src/data/sync/tripCoreV2SyncWorker.ts:142](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/sync/tripCoreV2SyncWorker.ts#L142)

以下持久列名是既有 owning 领域表；设备 accepted mirror 使用上述 `trip_core_` 前缀。表格中 S 只说明源码通路；新 AI 字段/模式要按准确范围做 L1/L2，改变 Cloud 合同需相关 L3。

## A2 P2 Flight 全字段

Create 初始一行，普通用户看到航班号、出发日期、Participants；“手动填写详细信息”或 lookup 回填展开端点。Edit 默认展开同一完整字段组，未新增独有业务字段。新增行使用 `initialDate`，不是上一行日期。日期 Picker 的 Trip Start 仅导航参考。

| 实际 Draft 字段       | Create / 必选与默认                                            | Edit                                  | 持久位置 / 保存语义                                                                | 状态与 AI 可用性                                                              |
| --------------------- | -------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `flightNumberLiteral` | 必填非空 literal；默认空；≤255                                 | 可改，原值                            | `trip_flight_intents.flight_number_literal`；稀疏 identity，不是 qualified service | S；材料可提取；Online Search 输入验证比手动 literal 更严格，不能限制普通 Save |
| `departureDate`       | 必填真实日历日；initialDate 或空                               | 可改                                  | `CREATE_SPARSE_FLIGHT.departureDate`；有端点时 origin local_date                   | S；只能采用明确出发地日历日期                                                 |
| `originCode`          | 展开后可选、空；手动 Save 长度≤8                               | 同 Create                             | ORIGIN `trip_endpoint_details.airport_code`                                        | S；可填明确 code；不宣称内部 Airport ID                                       |
| `originName`          | 与机场 picker 同组，可选、空；≤255                             | 同 Create                             | ORIGIN `itinerary_transport_endpoints.authored_label`                              | S；可填机场描述，不产生 accepted Place                                        |
| `originTerminal`      | 可选、空；≤128                                                 | 同 Create                             | ORIGIN `trip_endpoint_details.terminal`                                            | S；材料支持可提取；现行 lookup /1 不支持该字段                                |
| `departureTime`       | 可选，空；HH:mm                                                | 同 Create                             | ORIGIN local_time/clock_precision，authored ESTIMATED                              | S；保留当地 clock，不制造 instant                                             |
| `departureZone`       | 可选、空；选择机场可能从目录填入；目录无确定 zone 时显示手输框 | 同 Create                             | ORIGIN zone_id                                                                     | S；需有效 IANA；不得设备时区代填                                              |
| `destinationCode`     | 展开后可选、空；≤8                                             | 同 Create                             | DESTINATION airport_code                                                           | S；与 arrival 角色绑定                                                        |
| `destinationName`     | 可选、空；≤255                                                 | 同 Create                             | DESTINATION authored_label                                                         | S；同 originName                                                              |
| `destinationTerminal` | 可选、空；≤128                                                 | 同 Create                             | DESTINATION terminal                                                               | S；不能把登机 gate 写成 terminal                                              |
| `arrivalDate`         | 可选、空；与 datetime Picker/次日开关联动                      | 同 Create                             | DESTINATION local_date                                                             | S；有 arrivalTime 时必须有日期；跨国际日期线可早于出发本地日期，不能机械排序  |
| `arrivalTime`         | 可选、空；HH:mm                                                | 同 Create                             | DESTINATION local_time/clock_precision                                             | S；当前 UI 有按 clock 推次日的建议，不是 AI 证据或 instant                    |
| `arrivalZone`         | 可选、目录或手输，与目的机场绑定                               | 同 Create                             | DESTINATION zone_id                                                                | S；不从行程/手机推断                                                          |
| `participation`       | WHOLE_GROUP、people[]、selfPersonId=null；共用 selector        | 可改                                  | Item participation + `trip_item_participants`                                      | S；AI 只保留乘客名字观察，不直接产生 TripPerson ID                            |
| `key`                 | `flight-1` 等 UI 行标识                                        | 从读模型初始化                        | 无独立业务持久列                                                                   | Transient；禁止模型决定 Item UUID                                             |
| 多行、增加/移除行     | UI 已存在；不是业务字段                                        | 当前 Edit 仍读一个 Item，可增加临时行 | `segments.length>1`→CORE_PENDING/JOURNEY，Save 不可用                              | U + H；已批准 Journey/多段仍有 owning interface 缺口                          |

正式单航段 Create 是同 Item 的 CREATE_SPARSE_FLIGHT + SET_AUTHORED_FLIGHT_DETAILS；Edit 是 SET_AUTHORED_FLIGHT_DETAILS + SET_ITEM_PARTICIPATION。保持 SPARSE/未解析 civil，不自动 QUALIFY。`coreDefaults("member")` 当前为 PRIVATE，和 WHOLE_GROUP participation 是不同事实，AI 不改变分享可见性。旧 LOCAL_MANUAL 路径不因 AI 自动转为正式命令。

约束：合法日历日、HH:mm、有效 IANA；origin 日期与查询出发日期一致；arrivalTime 需日期；没有可靠区/offset 不能推 UTC 或 flight duration。现有 `suggestedFlightArrivalDate` 比较两个 clock 的次日行为只是一项 UI 建议；AI 填入明确 arrivalDate 时必须关闭该自动覆盖。不同身份/时区的机场与 clock 成组处理。

[src/features/day-feed/ManualFlightForm.tsx:36](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/ManualFlightForm.tsx#L36) [src/features/day-feed/FlightSegmentFields.tsx:127](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/FlightSegmentFields.tsx#L127) [src/features/day-feed/manualFlightFormFields.ts:11](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L11) [src/features/day-feed/manualFlightFormFields.ts:108](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L108) [src/domain/trip/authoredFlightDetails.ts:34](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/authoredFlightDetails.ts#L34) [src/data/repositories/manualFlightFormalPersistence.ts:470](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualFlightFormalPersistence.ts#L470) [src/domain/trip/tripCoreV2.ts:220](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L220)

## A3 P3 Stay 全字段

Create 与 Edit 基本组一致。起止日期必填；名称必填；钟点可缺。17:00/10:00 是打开 Picker 的显示种子，**不是已填写默认时间**。

| 字段                                | Create 必选/默认                    | Edit / 相比 Create 的新增                                    | 持久位置                                                             | 状态 / AI 回填边界                                                                  |
| ----------------------------------- | ----------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `title`                             | 必填，空；trim后1–200               | 原值可改                                                     | `itinerary_events.title`                                             | S；可提取住宿名；不是强制同时改 hidden propertyName                                 |
| `location`                          | 可选，null；≤500；Places 或自由文字 | 同 Create                                                    | `itinerary_events` 的 authored place 列                              | S；AI 只写 authored_label，不伪造 Apple选择/accepted坐标                            |
| `startDate`                         | 必填，initialDate 或空              | 可改                                                         | `start_local_date`                                                   | S；入住日                                                                           |
| `endDate`                           | 必填，空                            | 可改                                                         | `end_local_date`                                                     | S；退房日；≥入住日，同日非一律拒绝                                                  |
| `startTime`                         | 可选，null                          | 可改                                                         | `start_local_time`                                                   | S；用户实际计划入住钟点，不等于酒店允许入住窗口                                     |
| `endTime`                           | 可选，null；无endDate时禁用         | 可改                                                         | `end_local_time`                                                     | S；同日 end clock 不能早于 start clock                                              |
| `description`                       | 可选，null；≤5000                   | 可改                                                         | `itinerary_events.description`                                       | S；源材料明确 notes 可补，不能静默吞其他结构化字段                                  |
| `participation`                     | WHOLE_GROUP                         | 可改                                                         | Item participation/participants                                      | S；guest.name不是成员绑定                                                           |
| `checkInInstruction`                | 不显示；Create Save拒绝非空值       | **新增**；有instruction draft且eligible才能改；多条chain只读 | `trip_instruction_entries` ARRIVAL，APPEND/CORRECT，不是覆盖字符串列 | 条件S + H（Create缺口）；AI Edit回填前检查editable；空白是Keep，不能Clear           |
| `checkOutInstruction`               | 同上                                | **新增**；DEPARTURE资格同上                                  | `trip_instruction_entries` DEPARTURE                                 | 条件S；不可覆盖来源受保护或多chain内容                                              |
| `stayDetails.propertyName`          | 默认null；无独立输入                | 无独立输入，保留原值                                         | `trip_stay_details.property_name`                                    | B（Repository也可序列化）；旧scan曾随title写入，普通手动title并不自动同步，不能混同 |
| `stayDetails.permittedCheckinFrom`  | null，无输入                        | 无输入，保留原值                                             | `permitted_checkin_from`                                             | B；明确“允许入住开始”观察，不能当startTime自动写                                    |
| `stayDetails.permittedCheckinUntil` | null，无输入                        | 无输入                                                       | `permitted_checkin_until`                                            | B；与上述窗口成对，非用户计划钟点                                                   |
| `stayDetails.permittedCheckoutBy`   | null，无输入                        | 无输入                                                       | `permitted_checkout_by`                                              | B；非用户实际退房计划钟点                                                           |

保存：Create→CREATE_ITEM(P3) 含details/rooms[]；Edit按改变生成 SET_ITEM_TEXT/SCHEDULE/PLACE/PARTICIPATION、SET_STAY_DETAILS，指令经同一个 Header Save 加 APPEND/CORRECT。读写保留未修改时间精度/zone与rooms；不能通过 AI 将受保护 Source temporal proof擦成 MANUAL。该类时间更改会触发 `MANUAL_PLAN_TEMPORAL_AUTHORITY_REQUIRED`，是 owning 能力边界而非让用户反复点确认可解决。

UI没有时区字段；Create zone通常null，Edit保存保留已有zone。P3 联系方式、房型/房间、人数和更完整指令仍不能全部从当前 Create 保存；详见A6。

[src/features/day-feed/P3StayEditor.tsx:152](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P3StayEditor.tsx#L152) [src/data/repositories/manualPlanRepository.ts:59](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L59) [src/data/repositories/manualPlanRepository.ts:85](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L85) [src/data/repositories/manualPlanRepository.ts:909](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L909) [src/data/repositories/manualStayInstructions.ts:127](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualStayInstructions.ts#L127) [src/data/repositories/manualStayInstructions.ts:75](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualStayInstructions.ts#L75) [src/domain/trip/tripCoreV2.ts:274](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L274)

## A4 P4 Rental 全字段

Create 必填标题、取还日期、取还时间、取还地点；没有 Participants（Edit也没有）。新 Draft参与方式虽有WHOLE_GROUP默认，Repository拒绝更改P4 participation。Picker中出现当前时间不代表已填时间。

| 字段                               | Create / 默认                                 | Edit新增/变化                      | 持久位置                                   | 状态 / AI回填                                                            |
| ---------------------------------- | --------------------------------------------- | ---------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `title`                            | 必填，空；≤200                                | 原值可改                           | Item title                                 | S；Rental Name不是强制 supplier+class拼接                                |
| `startDate`                        | 必填，initialDate或空                         | 可改                               | Item start_local_date                      | S；Pickup                                                                |
| `startTime`                        | 必填，空；HH:mm                               | 可改；历史缺值可打开但Save仍须补齐 | start_local_time                           | S；不可自动填12:00                                                       |
| `endDate`                          | 必填，空                                      | 可改                               | end_local_date                             | S；Return                                                                |
| `endTime`                          | 必填，空；HH:mm                               | 可改                               | end_local_time                             | S                                                                        |
| `pickupLocation`                   | 必填，空；≤500                                | 可改                               | `trip_rental_places` PICKUP authored_label | S；Places结果当前只作文字，无自动accepted坐标                            |
| `returnLocation`                   | 必填，空；≤500                                | 可改                               | `trip_rental_places` RETURN authored_label | S；必须独立保留，不从Pickup猜测                                          |
| `sameReturnLocation`               | Transient；只有现有非空两地完全一致才初始true | 同规则                             | 无单独列；开关实际复制returnLocation       | 联动UI；AI若识别不同还车点不能让开关把它覆盖                             |
| `description`                      | 可选null；≤5000                               | 同Create                           | Item description                           | S                                                                        |
| `rentalDetails.supplier`           | 默认null，**不显示**                          | **新增**输入，≤500                 | `trip_rental_details.supplier`             | Edit S / Create B；不得隐藏写入Create                                    |
| `rentalDetails.reservedCategory`   | null，不显示                                  | **新增**输入，≤500                 | reserved_category                          | 同上；预订车型级别≠实际车辆                                              |
| `rentalDetails.actualVehicleModel` | null，不显示                                  | **新增**输入，≤500                 | actual_vehicle_model                       | 同上；不能从预订类别推实际车型                                           |
| `rentalDetails.verifiedPlate`      | null，不显示                                  | **新增**输入，≤64                  | verified_plate                             | 同上；现有字段名不意味着模型读到就获独立“已验证”资格，须用户审阅正常Save |
| `rentalDetails.orSimilar`          | null；无control                               | 无control，保留原值                | or_similar                                 | B；不能从车类别语句缺词推false                                           |
| `participation`                    | hidden WHOLE_GROUP                            | hidden/不可改                      | 继承Item参与字段                           | AI禁止patch，Repository明确守卫                                          |
| `location`                         | 固定null（继承基类）                          | 固定null                           | 不使用generic Item地点作为取还点           | 非产品输入；不可写pickup/return到此                                      |

日期范围沿用基类 end≥start / 同日时序检查；没有可编辑端点zone，Edit保留原zone。不据设备时区生成instant。Create与Edit保持Owner已有字段范围；如未来要让Create直接保存扫描得到的车型/牌照，必须明确批准对应可审阅输入的范围变化，不能仅因schema有键就暗填。

[src/features/day-feed/P4RentalEditor.tsx:130](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P4RentalEditor.tsx#L130) [src/data/repositories/manualPlanRepository.ts:98](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L98) [src/data/repositories/manualPlanRepository.ts:748](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L748) [src/data/repositories/manualPlanRepository.ts:909](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L909) [src/domain/trip/tripCoreV2.ts:274](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L274)

## A5 P5 Transport 全字段

Create/Edit 字段相同，无额外Edit输入。Draft默认类型TRAIN是一项可替换的表单默认，不是材料事实。

| 字段                | Create必选/默认       | Edit     | 持久位置                                         | 状态 / AI回填                                                       |
| ------------------- | --------------------- | -------- | ------------------------------------------------ | ------------------------------------------------------------------- |
| `transportType`     | 必填enum；默认TRAIN   | 原值可改 | `itinerary_transport_services.transport_subtype` | S：TRAIN/BUS/FERRY/WATER_TAXI/SHUTTLE/TRANSFER；其他类型不硬映射    |
| `title`             | 必填空；≤200          | 可改     | Item title                                       | S；一个名称可包含源service/operator文本，不伪造独立service identity |
| `departureDate`     | 必填，initialDate或空 | 可改     | ORIGIN local_date                                | S                                                                   |
| `departureTime`     | 可选null              | 可改     | ORIGIN local_time                                | S；缺clock是NTC方向，不填默认                                       |
| `departureLocation` | 必填空；≤500          | 可改     | ORIGIN authored_label                            | S；不是qualified station/place ID                                   |
| `arrivalDate`       | 可选null              | 可改     | DESTINATION local_date                           | S；跨日保留原date                                                   |
| `arrivalTime`       | 可选null              | 可改     | DESTINATION local_time                           | S；**当前允许有clock无date**，既有测试明确覆盖                      |
| `arrivalLocation`   | 可选null；≤500        | 可改     | DESTINATION authored_label                       | S；与date/clock独立可缺                                             |
| `description`       | 可选null；≤5000       | 可改     | Item description                                 | S；不吞platform/boarding独立语义                                    |
| `participation`     | WHOLE_GROUP           | 可改     | Item participation/participants                  | S；按现有actor-filtered selector，不凭姓名生成ID                    |

Create→CREATE_ITEM(P5)含origin/destination/service；Edit→SET_ITEM_TEXT、SET_TRANSPORT_DETAILS、SET_ITEM_PARTICIPATION。保留原service_key、operator/service字段、端点seconds、zone、annotations和operational facts；没有UI输入不等于可以在全量payload里清空它们。

P5 schema只校验两端各自日历日/clock，不在该层强制arrivalDate存在、arrival≥departure或推断时区。不能把P2的arrivalTime需date规则或P3/P4同城范围规则套给P5。跨时区的clock顺序不等于真实倒序；完整瞬时顺序需要已知zone/offset才可判。无法证明的异常用非阻断提醒，普通Save仍由现有合同决定。

[src/features/day-feed/P5TransportEditor.tsx:129](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/P5TransportEditor.tsx#L129) [src/data/repositories/manualTransportRepository.ts:50](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L50) [src/data/repositories/manualTransportRepository.ts:235](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L235) [src/data/repositories/manualTransportRepository.ts:283](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L283) [src/data/repositories/manualTransportRepository.test.ts:284](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.test.ts#L284) [src/domain/trip/tripCoreV2.ts:248](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L248)

## A6 已识别但当前普通表单不能完整保存的信息

| P类 / 信息                                                                 | 当前最准确分类                                                  | 处理原则                                                                                   |
| -------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| P2营销/运营carrier、codeshare、service number                              | Backend service模型B；当前手动authored/1无对应表单字段          | 留作标注来源的观察，不伪装成已存service                                                    |
| P2 PNR/Booking、Ticket、乘客名、Journey membership/order                   | H；部分Backend实体/关系B，但当前Form无完整消费者                | 不把PNR当Journey，不从名字生成授权，不自动建Ticket/Booking                                 |
| P2 gate、状态、延误/取消                                                   | 现有手动字段无路；live status provider仍非本项目最低依赖        | 仅来源/时效清楚的显示信息；不填terminal；新增保存语义须Owner决定                           |
| P3 room category/quantity/capacity                                         | `trip_stay_rooms`与SET_STAY_DETAILS支持B；UI无rooms编辑         | 观察并保留多room，不压成propertyName或quantity=1                                           |
| P3 联系电话/地址以外contact                                                | H（批准Edit含Contact）；未见当前typed Stay联系方式Form/Save路径 | 不新建字段；作为未写入信息显示                                                             |
| P3允许入住/退房窗口                                                        | B（见A3）                                                       | 不混同计划clock；隐藏字段不自动写                                                          |
| P4供应商/车型/牌照Create                                                   | B；现有Owner方向仅Edit暴露                                      | Create只观察；Edit按实际可见字段回填                                                       |
| P4 contact、pickup/return instructions                                     | H；通用Instruction命令部分B，当前RentalForm无消费者             | 识别保留，不能借P3instruction port写P4                                                     |
| P5 operator/service number、platform/pier、MEETING/CHECKIN/BOARDING_CUTOFF | Backend B（SET_TRANSPORT_DETAILS），当前Repository/UI未暴露     | 保留源label/角色，待确切Form serializer；不丢失已有后端值                                  |
| P5 berth/carriage、自定义动态fields/labels                                 | H；不等同所有键都有正式Backend列                                | 未写入观察；不能任意Core JSON                                                              |
| P5 booked taxi/cable car/custom类型                                        | H（批准范围），当前六enum无路                                   | 保留真实类型与对象，不要求用户改成错误类型；完整该类保存仍是已批准的enum/Form owning delta |
| 各类价格/已付款/退款/保险/乘客权限                                         | 源商业观察≠Ledger/Entitlement                                   | 不写财务或授权字段；无本次新产品范围                                                       |

[src/domain/trip/tripCoreV2Commands.ts:105](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2Commands.ts#L105) [src/domain/trip/tripCoreV2.ts:220](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L220) [src/domain/trip/tripCoreV2.ts:274](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L274) [src/domain/trip/tripCoreV2.ts:248](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L248) [docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md:4](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md#L4) [docs/ops/native-forms-p3-20261025/contract/FORM_AUTOFILL_FIELD_MATRIX.md:5](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/ops/native-forms-p3-20261025/contract/FORM_AUTOFILL_FIELD_MATRIX.md#L5)

## A7 多对象合同与现实缺口

| P类 | 历史批准                                                            | 当前实现                                                                                   | 最简必要衔接（设计，不实施）                                                                                |
| --- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| P2  | 同Form N Segment；显式有序Journey，Create/Edit全段编辑；Booking独立 | segments[] UI，>1 Save被阻；Edit单Item；未定位到同Form durable Journey身份/成员/顺序写接口 | 保留N段Draft；复用逐Item普通Save，同时由Core补齐原GAP-03最小持久分组接口。**只存独立段不等于已完成Journey** |
| P3  | 一个材料多个独立Stay，逐个重复/目标处理                             | Source结果可有多个；当前UI择一写同一个Draft，不保有N个可保存表单                           | 会话内N份既有StayDraft/Editor内容；同一个Header Save逐对象普通Repository提交                                |
| P4  | 一个Booking可有多车辆独立Rental identity；同ref/time不判重          | 单Rental Draft，Scan chooser无consumer                                                     | N份RentalDraft，不把同ref车辆合并，逐对象普通Save                                                           |
| P5  | 材料多个独立Segment，不复制Ticket/Booking/expense                   | 单TransportDraft，Scan无consumer                                                           | N份TransportDraft；独立端点/参与者，逐对象普通Save                                                          |

Core `commitManualBatch` 的非指令批次限制同一个ITEM，不能把跨对象数组塞进它。跨对象局部成功必须保留各对象原operation；不是撤销已保存Item、自动重新创建或借ImportReview。P2分组要求已在原Core Supplement GAP-03明确，属于**已有批准未实现的接口缺口**，不是请Owner重新决定要不要多对象。

原始依据：[Part1产品合同](/Users/xoery/Downloads/OTR_FORM_BOOKING_PART1_V1/PRODUCT_DELTA.md)；[Core补充包GAP-03](/Users/xoery/Downloads/OTR_FORM_PART1_CORE_DELTA_V1.zip)内`OTR_FORM_PART1_CORE_DELTA/FORM_PART1_CORE_DEPENDENCY_SUPPLEMENT.md`；Part2见[docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md:4](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/docs/ops/native-forms-p3-20261025/contract/PRODUCT_DELTA.md#L4)。[src/features/day-feed/manualFlightFormFields.ts:108](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L108) [src/data/repositories/tripCoreV2Repository.ts:1718](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/tripCoreV2Repository.ts#L1718)

## A8 已跑验证与未解决风险

在独立pinned archive、既有依赖、`--cache=false --configLoader runner`运行12个相关套件：**264 tests＝261 PASS / 3 FAIL**。10套件通过；2套件失败。仅使用测试进程内SQLite fixture，不触碰实际DEV/设备数据库；未新增/修改任何migration。

- P3 `P3 mixed Edit permits ... five ITEM edits plus two Instruction commands`：REVISION_CONFLICT，出现在`validateManualInstructionsWithinTransaction`的Core预演；不能称该混合保存全通过。[src/data/repositories/manualStayRepository.test.ts:1370](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualStayRepository.test.ts#L1370)
- P5 `performs ordered same-ID ...` 和 `preserves service fields ...`：canonicalCoreJson遇到undefined/null对象。`serviceFor`按schema keys重建对象，新增可选identity_state键可能形成undefined，是需要 owning修复核查的具体位置；本审计未认定唯一根因。[src/data/repositories/manualTransportRepository.test.ts:206](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.test.ts#L206) [src/data/repositories/manualTransportRepository.test.ts:341](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.test.ts#L341) [src/data/repositories/manualTransportRepository.ts:114](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L114) [src/domain/trip/tripCoreV2.ts:248](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/domain/trip/tripCoreV2.ts#L248)
- 单独重跑这两个套件：59 tests＝56 PASS / **同3 FAIL**；不是仅并行总跑偶发。
- P2正式authored保存测试、四个Form UI套件、P4保存等通过，不能覆盖所有真实Cloud场景。[src/data/repositories/localManualFlightRepository.test.ts:761](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/localManualFlightRepository.test.ts#L761)

结论：字段库存与源码Save合同已审计；P3混合指令/P5部分Edit有可重现基线测试风险。**AUDIT_COMPLETE；不是LOCAL_PASS或CLOUD_E2E_PASS。** 设计应保留这些字段能力，实施阶段先修/资格验证既有路径，不能以测试失败删除产品能力。
