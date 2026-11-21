# Phase B Backend candidate

基线 `065c4599c7476837125755b99326b10004d2a15c`（共同文档提交），代码等同远端 Main `31e20eefa701f33c43498e03ebaa35f7caa94df8`。字段输入 `OTR-AI-FORM-FIELDS-V2-2026-11-21.1`。本地暂未发现独立 A 实现提交。原审计到当前 Main 的相关 Form、Repository、Provider 路径无差异。未用历史保存测试结果作本分支验证。

| Main 实现差异                                                                         | Phase B 处理                                                                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Flight /1 使用受保护的旧 journal、usage admission、11 种字段与 Native Create 自动查询 | 新 /v2 独立短请求使用共同 P2 词汇，契约要求显式点击。Consumer 迁移由 C 完成，旧链应继续履行旧请求和回读合同。 |
| P3 指令只有 Edit 条件路径，P4 车辆详情仅 Edit，P5 只有六种已接通类型                  | P3 指令先作为观察，留给 C 按旧资格处理。P4 按模式约束。P5 其他类型进入观察，保留原类型，不补默认 TRAIN。      |
| Main 的 PDF decoder 只提取有文本的页面，Native 暂无扫描 PDF 光栅化端口                | Backend 支持原始可读 PDF 和客户端明确选定的 PDF 页图输入。扫描 PDF 的自动选页/栅格化由 C 接入。               |
| 原文留存曾是公开问题，Owner OD-09 已明确                                              | 原件在 C 进入 Documents。B 的内容与建议只存在当次请求。                                                       |
| P2 持久 Journey 和 P3/P5 保存仍属于各自的已有接口缺口                                 | 多对象在 B 原样保留。业务分组、保存和读回由 A/Core 交付。                                                     |

执行范围为两条默认关闭的 advisory 路由、现有 DEV 密钥和受限 decoder、同类 Schema 校验、定向回归及有限真实 Provider 验收。无 Schema 或业务数据写入。

## 接口合同

两路均为 `POST`、`Content-Type: application/json`、普通账户的 `Authorization: Bearer …`。从路径取 Trip，服务端核对 `canWriteTrip`。Edit 必须提供 `targetItemId` 和已读 `targetRevision`。上传和解码完成后、第一次 Provider 派发前，Core advisory reader 核对 Trip 撤权与生命周期，Edit 另核对目标 ACL、family 和 revision。Flight 在同一个有界请求内复用这次权限决定。正常账户的认证失败沿既有 HTTP 认证错误。

`/v2/trips/:tripId/form-assist`

```json
{
  "version": "otr.form-assist/1",
  "requestId": "assist-1",
  "formId": "current-form",
  "binding": { "mode": "CREATE" },
  "family": "P3",
  "materials": [
    {
      "id": "s1",
      "label": "Pasted confirmation",
      "kind": "TEXT",
      "text": "Stay: Harbour House, check-in 2026-12-12, check-out 2026-12-14."
    }
  ]
}
```

材料使用一次请求内唯一的 `id` 和简短 `label`。TEXT 带 `text`。PDF 带标准 base64 `data`。IMAGE 带 `mediaType` 和标准 base64 `data`。PDF_PAGE 另带原 PDF 的 1-based `page`，由宿主明确选择和光栅化。允许 PNG/JPEG/GIF/WebP 输入，复用已有限制格式、解码和去元数据的沙箱。文本 PDF 来源回传所处理页码。损坏、加密、无法完整抽取文字的扫描 PDF 或超限材料会失败，供用户转换成明确选中的页图重试。后端只向 DeepSeek 发送受限文本与规范化图像。

`/v2/trips/:tripId/flight-enrichment` 使用相同的版本、requestId、formId 与 binding。其余字段为 `trigger: "USER_CLICK"`、规范化 `flightNumber`、本地 `departureDate`，以及可选 `originCode`/`destinationCode`。仅在用户点击时生成新请求。Backend 验证触发声明，物理点击由 Native 宿主保证。查询只使用航班号、日期和机场代码，固定一次 Search。有可用来源时最多一次 JSON 提取。使用摘要/检索片段控制证据大小。保留文献链接、检索时间与逐字段直接引文。只有明确标注出发／到达角色的完整片段，同时证实单一航班、请求的本地出发日期与该字段值时，才可成为非 uncertain 建议。泛航线时刻、航段歧义或日期不明的检索值保留为参考。仅日期不同的历史记录也可以提供路线参考。

两个响应都回显版本、字段合同、requestId、formId、mode、family，返回 `sources`、`objects`、`coverage`、`issues`。每个对象含请求内 `ref`、`sourceIds`、`fields`、`uncertainFields`、`observations`。Flight 对象另外含 `quotes`。以实际存在的键处理未知值；无值的键省略，空结果用 `objects: []`。覆盖是针对本次送检材料的抽取状态。模型提取值仍需用户核对。来源 ID 独立绑定已送检资料或检索来源，不能指向任意外链。

## 字段覆盖矩阵

| Family        | Create / Edit 建议路径                                                                                                                                                                                                           | 观察及空值边界                                                                                                             | DEV 小样本与定向 Schema                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| P2            | `flightNumberLiteral`、`departureDate`；`originCode`、`originName`、`originTerminal`、`departureTime`、`departureZone`；`destinationCode`、`destinationName`、`destinationTerminal`、`arrivalDate`、`arrivalTime`、`arrivalZone` | 时区必须可校验。Arrival clock 需要 arrival date；允许跨日界线日期更早。机票、人员、已验证资格、Journey 关系不进入 fields。 | 文本两航段，第一段抽出 origin terminal、端点及本地时钟，第二段缺时钟时省略。定向测试逐键验证 13 项。    |
| P3            | `title`、`location`、`startDate`、`endDate`、`startTime`、`endTime`、`description`                                                                                                                                               | 入住允许窗口、room、contact、指令保留为观察。当前 Item ACL 能验证整体 Edit，未提供指令级 patch 资格。                      | 两页两处住宿俱保留，入住窗口为观察，独立计划抵达 19:00 为 startTime；七项逐键通过。                     |
| P4            | `title`、`startDate`、`startTime`、`endDate`、`endTime`、`pickupLocation`、`returnLocation`、`description`。Edit 另含 `rentalDetails.supplier/reservedCategory/actualVehicleModel/verifiedPlate`                                 | Create 仅保留供应商、车型等观察。`orSimilar`、参与者与 generic location 不进入 fields。                                    | PNG 识别不同取还地点与时间，保留供应商和预订类别观察。基本八项逐键测试，Edit 四个详情通过模式隔离测试。 |
| P5            | `transportType`、`title`、`departureDate`、`departureTime`、`departureLocation`、`arrivalDate`、`arrivalTime`、`arrivalLocation`、`description`                                                                                  | 六种既有 type。Platform、service、boarding 等作观察。更宽类型保留资料，省略 transportType。允许只知道到达时钟。            | 两对象：FERRY 到达 19:30 无日期；Cable Car 保留原始类型作观察。九项逐键测试。                           |
| Flight Search | 使用同一 P2 字段 Schema，带来源 URL 和直接引文                                                                                                                                                                                   | 只有核对到查询日期与航班证据的单航段字段可以作为建议。其他已有依据的值仅作参考。                                           | NZ1/JFK/AKL 返回三项引文绑定参考。首次新合同返回的模型输出被拒，显式诊断重试成功。                      |

## 错误、资源保护和接线

- 默认关闭。候选 DEV 装配使用 `OTR_DEV_AI_FORM_PROVIDER_ENABLED=1`、现有 `OTR_DEV_DEEPSEEK_API_KEY` 和确切 DEV Supabase origin。只复用 Backend 私有密钥注入。DeepSeek 地址固定、POST 禁止重定向；日志只有路由模板、服务端 request ID、状态和耗时。
- Form JSON 最多 24 MiB，Flight 8 KiB，最多五份材料。上传图片每份 12 MiB，规范化提交图 2 MiB，原 PDF 10 MiB（现有 decoder 上限），累计 UTF-8 文本 32 KiB；Provider 响应 128 KiB，每次最多 32 个对象。客户端为超量材料保留未选部分，可明确拆分本次范围。
- 同账户同时 1 个、每分钟 6 个、全进程同时 2 个。HTTP 请求阶段共享 45 秒信号，Search 独立 5 秒，单 Provider HTTP 最长 30 秒，解码器保留自己的受限进程超时。商业用量和价格不影响成功响应。
- `400` 协议/JSON，`403` 权限，`405` method，`409` Edit revision，`413` 资源大小，`422` 材料无法解码，`429` 本进程繁忙/基础限速，`502` 上游 HTTP/包络/输出失败，`503` 服务或权限查询不可用，`504` Provider 超时。标记 `NOT_STARTED` 或 `MAY_HAVE_STARTED`。上游 401 映射为 502；客户端不能据此刷新会话并重发。
- 外壳/截断错误整份拒绝。有效外壳内按来源隔离对象、逐字段校验，无效项有保留兄弟时返回 `PARTIAL` 和 `INVALID_PROVIDER_OUTPUT`。全部无效返回错误，明确的有效空结果才返回 `NO_MATCH`。没有自动调用补救。requestId 只做关联；并发请求会拒绝，顺序重传可再次计入 Provider 执行。取消和进程丢失无法证明未发出；客户端不自动重传 POST。显式重试用新 ID。
- Phase C 必须在收到响应时重新核对会话、表单目标及编辑基线，只应用允许的字段，不将 Flight 的 `uncertainFields` 自动回填。原件持久化、Documents 关联、字段冲突和普通 Save 的职责由原消费者继续履行。

## 初始候选的实际 DEV 证据

权限简化、局部隔离及新版 Flight 投影的验收见 [Phase B 集成修复](PHASE_B_INTEGRATION.md)。

在已运行 DEV Backend 容器中通过标准输入执行一次性候选 bundle。密钥留在原有注入环境，使用合成预订资料加一条公开查询，并调用候选本身的 decoder、DeepSeek transport 和输出校验。没有部署候选、读取/写入业务记录或使用 Production。两轮共 12 次请求，Flight 诊断再用 2 次，共 14 次。重复的 Flight Schema 拒绝保留为真实失败；第三次成功，说明模型输出仍可能不稳定。成功响应、调用次数、毫秒数及 fixture 哈希见 [DEV evidence](PHASE_B_DEV_EVIDENCE.json)。

真实验收验证的是 Provider 序列、字段和 decoder。正常账户 ACL、请求限速与 HTTP 错误由本地回归验证。已部署的新路由、正常账户端到端、实机 PDF_PAGE 和 Phase C 保存闭环仍待相应集成资格。

定向验证通过 10 suites / 183 tests，包括普通账户与 Trip 权限、Edit ACL/revision、HTTP chunked 限制、旧 Enrichment、共享 Provider 解码器和启动回归。全仓 TypeScript、定向 ESLint、UI guard、两个 Backend bundle 及新增文件格式检查通过。最后的引文归属投影使用真实捕获的 Search/Completion 离线重放，除重放检索时间外与成功响应相同。
