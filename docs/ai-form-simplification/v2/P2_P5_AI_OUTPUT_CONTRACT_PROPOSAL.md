# P2–P5 AI 输出合同建议

基线：2026-11-21（NZDT），GitHub remote Main `3e57da8af74928fb908021a7d73377015b8a33fa`，由 GitHub connector 核对后，以同一 Git object 的独立 archive 审计。只读产品/代码审计及设计；不修改产品源码、主线文档、数据库、Shared DEV、Native Beta 工作树或 Git refs。文中“建议”均待 Owner 审核，不构成实施授权。V2 明确覆盖前轮“复用 V3 业务流程”的建议：AI Form 仅 P2–P5，Universal Import V3、MCP 独立。

本文件以 [Phase A字段矩阵](P2_P5_MANUAL_FORM_FIELD_MATRIX.md) 为输入，**不反向改变Manual Form**。AI只返回当前P类的建议值与未写入观察。AI Form不创建Import Batch/Task/Review/Candidate/Save，也不参与MCP。Flight Enrichment用同一P2 Draft词汇，但输入是明确点击的number/date/context。

## A9 输出原则

1. Provider没有任何Item/Person/Booking/Document UUID分配权。`formId`、mode、目标item/revision、Account/Trip及requestId由客户端/Backend绑定，不由模型生成。
2. Provider值使用既有Draft field names与基本类型；缺失/未知字段**省略**。不返回null清空、空字符串伪值、默认时间/币种/人数。完整表单required schema只在正常Save应用，抽取结果允许partial。
3. Schema可表达不等于可以写：按Create/Edit与实际可见/可编辑字段生成允许集合。隐藏B字段、readonly指令及无保存路径的事实进`observations`，不悄悄序列化。
4. 支持同类型N对象。数组元素是一次请求内临时对象，不是canonical Candidate、独立状态机或新存储实体。不同车辆/住宿/航段不能因同ref/time折叠。输出达到上限或被截断要报coverage不完整，不能悄悄留下第一项。
5. 来源只需足以让用户回看：材料ID/文件显示名或检索URL/取得时间，及对象引用哪些来源；有争议时显示短原文片段。**不要求字段UTF8 offset、像素region、Source seal或独立证据Admission。**
6. 模型声称高confidence不是“可靠”的充分条件。可靠＝源材料明确、正确对象与角色、通过既有值验证、无实质矛盾；无法验证真实世界准确率，仍为可审阅建议。

## A10 最小响应结构（概念JSON，不是已安装API）

```json
{
  "version": "otr.form-assist/1",
  "requestId": "client-request-id",
  "family": "P3",
  "formId": "client-form-id",
  "mode": "CREATE",
  "sources": [{ "id": "s1", "label": "stay.pdf", "kind": "PDF_TEXT" }],
  "objects": [
    {
      "ref": "o1",
      "sourceIds": ["s1"],
      "fields": {
        "title": "Harbour Stay",
        "startDate": "2026-12-14",
        "endDate": "2026-12-16"
      },
      "uncertainFields": [],
      "observations": [
        {
          "label": "Room",
          "value": "Twin room",
          "sourceIds": ["s1"],
          "reason": "NO_FORM_FIELD"
        }
      ]
    }
  ],
  "coverage": "COMPLETE",
  "issues": []
}
```

`version/requestId/family/formId/mode`由Backend可信请求上下文生成并核对；`ref`由响应解码按序分配，仅用于当前UI行；Provider只负责objects的字段、源索引和简短问题。`sources.kind`可为TEXT/IMAGE/PDF_TEXT/PDF_PAGE/WEB，WEB需url与observedAt，必要时applicableDate（取得日≠适用日）。前端仍用本地capture context检查Account generation/目标revision和每字段编辑版本。

`uncertainFields`为**存在但不可自动应用**的键，值可让用户核对；默认不进入Draft。`issues`使用少量明确原因，如NO_MATCH/AMBIGUOUS_OBJECT/INCOMPLETE_MATERIAL/UNSUPPORTED_FIELD/INVALID_DATE/PROVIDER_UNAVAILABLE；`coverage` COMPLETE/PARTIAL/UNKNOWN仅指本次所选材料的处理覆盖，不声称旅行资料完整或业务已保存。HTTP错误包含requestId、safe code、execution=NOT_STARTED/MAY_HAVE_STARTED，不把异常内容/密钥/整份文件返回日志。

允许对象最多32个、来源最多5个、响应128KiB等是复用现有量级的**建议技术界限**，不是永久产品最多32段。输出length、空白、无效JSON或oversized时本次不自动采用；有有效已解析独立对象也必须清楚标PARTIAL与遗漏，不从截断JSON抢救猜值。

## A11 当前允许的可写字段

| P类/模式       | `fields`可提议并回填的当前路径                                                                                                                                                                         | 明确不在当前自动patch集合                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| P2 Create/Edit | flightNumberLiteral, departureDate, originCode, originName, originTerminal, departureTime, departureZone, destinationCode, destinationName, destinationTerminal, arrivalDate, arrivalTime, arrivalZone | key/ItemId、participation、qualify/proof/instant、carrier/service/Booking/Ticket/Journey membership                |
| P3 Create      | title, location, startDate, endDate, startTime, endTime, description                                                                                                                                   | hidden stayDetails全部、checkIn/OutInstruction、room/contact/People                                                |
| P3 Edit        | Create集合；另checkInInstruction/checkOutInstruction仅在当前字段editable=true时                                                                                                                        | hidden stayDetails；来源受保护、多chain、过期或无owning eligibility的指令                                          |
| P4 Create      | title, startDate, startTime, endDate, endTime, pickupLocation, returnLocation, description                                                                                                             | rentalDetails隐藏字段、participation、generic location                                                             |
| P4 Edit        | Create集合 + rentalDetails.supplier/reservedCategory/actualVehicleModel/verifiedPlate                                                                                                                  | orSimilar无control；participation；不能把booked class填actual model                                                |
| P5 Create/Edit | transportType, title, departureDate, departureTime, departureLocation, arrivalDate, arrivalTime, arrivalLocation, description                                                                          | participation、两端zone（UI无输入）、service identity、operator/number单独字段、platform/pier/dynamic/instructions |

字段上限、calendar/clock/IANA验证直接复用Phase A各schema的字段验证；输出结构校验不加载普通表单required规则阻断一个partial对象。P2 code仍为观察，不凭3字母取得机场资格；P5类型仅当前六种，unsupported custom保留原文而非默认TRAIN。P3/P4没有输入路径的zone同样不静默补入Command。

这些是**回填集合**，不是AI识别上限。B/H扩展信息尽量识别并保留到observations，让用户看到“尚未写入表单”；没有合适持久接口时正常Save不会保存它，界面必须直说。不能用“识别成功”覆盖“不能保存”。材料中完整地址/车型/指令等不能静默丢弃，也不能默认全塞description声称结构化同步完成。

[src/features/day-feed/manualFlightFormFields.ts:11](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L11) [src/features/day-feed/manualFlightFormFields.ts:108](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/manualFlightFormFields.ts#L108) [src/data/repositories/manualPlanRepository.ts:85](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L85) [src/data/repositories/manualPlanRepository.ts:98](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualPlanRepository.ts#L98) [src/data/repositories/manualTransportRepository.ts:50](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualTransportRepository.ts#L50) [src/data/repositories/manualStayInstructions.ts:75](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/data/repositories/manualStayInstructions.ts#L75)

## A12 Flight Enrichment特有约束

现有/1 wire只支持11种字段，不含terminal；新共同P2输出若含terminal或上述字段命名，属于**新版本advisory DTO**，不能替换旧客户端/旧pending journal的/1。建议在独立v2请求入口提供新DTO，旧记录/回读原样保留。不是在当前代码里直接改schema名称。

一次请求固定number、departure local date和必要origin/destination已知描述，必要时同flight number的leg上下文；不发送乘客名、PNR、完整trip材料。结果必须能指向请求service/date/leg；有多个leg不自动选首项。未证实日期的通用route/clock只能参考。Online Search来源不证明用户持票、出票、实际飞行、实时gate/取消或受保护connection。flightNumber或date被用户改动后结果失效。

代码现况：`createHostLookupProvider`构造Search+一次Extraction；`projectFlightSuggestions`依据quote/date/identity作投影；`applyFlightLookup`只映射其中一部分。可复用其防造值逻辑和airport目录，**不照搬usage/entitlement/one-time QA门禁到Beta新请求**。[backend/src/flight-enrichment/provider.ts:29](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/backend/src/flight-enrichment/provider.ts#L29) [backend/src/flight-enrichment/projection.ts:17](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/backend/src/flight-enrichment/projection.ts#L17) [src/features/day-feed/flightEnrichmentDraft.ts:33](https://github.com/xoery83/OTR-mobile/blob/3e57da8af74928fb908021a7d73377015b8a33fa/src/features/day-feed/flightEnrichmentDraft.ts#L33)

## A13 来源、隐私与生命周期

| 数据                                       | 归属/生命周期                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 原始PDF/图片/粘贴文本                      | Local-private/Draft；用户主动Analyze时提交必要表示给Backend/Provider；Backend临时副本完成/失败清理。不是自动上传云端Document                           |
| Provider值、未写入观察、源引用、Undo patch | 当前表单Draft/Transient；Cancel丢弃会话结果；不产生正式Item。普通表单本身尚无全局冷恢复承诺                                                            |
| 正常Save后可写字段                         | 既有Cloud-shared Item合同；字面值按当前用户普通Save而非AI直接写入                                                                                      |
| 业务receipt/已提交队列                     | 既有durable owning机制，保存原身份直至正常恢复，不因关闭AI UI删除                                                                                      |
| 原件/来源的永久Item关联                    | **当前Manual Save未接通**；本设计不伪造。如果Owner要求“Save后还能打开本次材料”，须独立复用实际Document附件owning接口并跟踪其回执，不能借Import业务Save |

来源在本次检查/回填期间始终可见。Save完成后是否必须长期保留并关联材料，是本轮唯一明显超出现有Manual Save的产品取舍（见Phase C Owner问题）；在决定前不能对用户说附件已保存。保留来源不等于重建字段证明链。

## A14 合同验收与阶段Gate

L2至少覆盖：所有字段逐一Create/Edit允许集、脏值/clear、缺字段、嵌套P4字段、P3指令eligibility、P2国际日期线与airport zone、P5partial arrival、多对象同ref不同identity、错误来源index、未知path保留、输出截断、异账号/换目标/late回调。L1/L3及原保存恢复见Phase C；目前只有源码审计和基线测试，无新合同运行证据。

状态：**PHASE_A_DESIGN_READY / OWNER_REVIEW_PENDING**。B/C建立在本表的现有字段集合；Owner若调整字段范围，先更新A，再调整Prompt与输出，禁止倒置顺序。
