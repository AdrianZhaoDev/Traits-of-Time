# 《穿越了这次我带大喇叭逆袭》路线 A 全面重构实施计划

**状态：Phase 1 契约；未实施。** 本文替代 [旧王权滑卡方案](./王权滑卡重做设计方案.md) 中与路线 A 冲突的玩法、数值和流程。保留原生 Canvas／Layout、`SwipeEngine` 纯状态转换、`SwipeController`＋双槽 `SwipeStore`、现有音效/特效与微信分包。不回接逐年人生玩法，不引入新渲染框架、远端服务或付费素材生成。文中的新增字段和 API 均为目标契约；数值表是首轮校参输入，**不是已测胜率**。

**玩家循环：** 带喇叭进场 → 按当前四维选代价或用一格电换第三条出路 → 看上一幕翻车／反杀 → 把奇物配成新打法 → 晒一张《大明奇葩号外》 → 买改装再开。保留 **30 张实际结算牌、8 个历史节点、三幕**，支线占普通牌位置，不延长牌数。笑点来自现代商业话术撞上明代街坊规矩，后果落在玩家的承诺、面子和账本，历史灾难不是笑料。

## 1. 现有实现：保留什么，替换什么

| 证据 | 路线 A 决策 |
| --- | --- |
| [`manifest.json`](../assets/resources/data/reigns_ming/manifest.json)：`schema_version: 1`、`0.3.0-phase3`、补给 `[6,14]`；3 身份、90 牌＝72 普通＋8 Boss＋10 羁绊金牌；27 张卡有单一 `megaphoneOverride`。 | 8 张 Boss 的 ID、回合、史年不动。新增第 1 幕固定引导和第 2 幕补给。保留原 ID，改内容与规则；追加新 ID，不占用旧 ID。 |
| [`engine.ts`](../src/reigns/engine.ts) `drawCard`：Boss 优先；旧注入队列直接出队，**不查** `condition`、次数、幕／地区。实际只有 `N_CORN_TRIAL` 的奇物介入注入，选项没有 `addFlags`。 | 继续用 `injectCardIds` / `addFlags` / `removeFlags`，补队列准入、顺序、可达性和防循环；不开第二套剧情引擎。 |
| 8 件奇物只有 4 件默认开，旧付费件共 165 声望；5 个羁绊。`settleDelta` 支持全属性按标签倍率；`rechargeMegaphone` 每 6 牌或任一指标 ≤15／≥85 即回电；举喇叭后改滑普通方向还可能扣电。 | 18 件／默认 10 件／9 羁绊；从通用减伤转向局部倍率、主动技能和资源转换。去掉危机回电与试举扣电，只在确认有效喊话时扣费。 |
| 37 结局记录＝8 边界＋28 `card`＋1 通关；**28 个原始 `deathId` 选择全在右侧**。72 普通卡按 `weight` 加权、左右等概率的裸 Δ 均值约 `(-2.97,-0.71,+0.22,-0.37)`，不含条件淘汰、被动、喊话或策略；不能拿这个值解释全局人脉死亡。 | 旧右滑必死全部撤销；8 个边界有同等调参预算。用 Phase 4 归因实际 Δ、来源与策略，不把任务报告的 92% 当新仿真结果。 |
| [`controller.ts`](../src/reigns/controller.ts) 先 `identity`／`confirmIdentity()` 后起局，初始 `draftOffers` 再拦一次；[`view.ts`](../src/reigns/view.ts) 卡桌 `bannerText` 先看新卡喊话和 `activeHijack`，才读 `lastOutcomeToast`。[`renderer.ts`](../src/reigns/renderer.ts) 飞牌动画结束才提交。 | 首卡之前无确认、无补给；成功存档即刻进入独立结果层，下一张的联动提示不能抢。输入提交与飞牌表现解耦，按卡实例防连按。 |
| [`art.ts`](../src/reigns/art.ts) 按单 `portraitKey` 缓存 200×200 Canvas，五官写在角色分支里。`view.ts` 已用银粮／官威，[`share.ts`](../src/reigns/share.ts) 仍用家资／权势。 | 角色衣帽和五官表情分层；`SWIPE_STAT_LABELS` 供 HUD、图鉴、说明与海报共读，旧逐年玩法的五维不改。 |
| [`store.ts`](../src/reigns/store.ts) v1 运行槽按内容版本拒绝续局，编码校验和、代际与回读；图鉴备份已可防止错账，双倍还需写回局内标志。`social.ts` 只在终局设置菜单，其他状态主动隐藏；SDK 已有单视频槽和 `isEnded === true` 判定。 | v2 保留双槽护栏，图鉴迁移不丢权益；双倍奖励仅用图鉴收据做事实来源。右上角常驻转发，4 个奖励点复用原 SDK 槽。 |
| [`simulate-reigns.ts`](../tools/simulate-reigns.ts) 当前每策略 200 seed，`balanced` 用当牌净 Δ 向 50 靠拢、`random` 等概率 L／R／可用 M，`combo_hunter` 用全解锁；[`validate-reigns.mjs`](../tools/validate-reigns.mjs) 与 loader 固定读 8 文件。 | Phase 4 固定策略与训练／留出种子。Phase 2 维持 8 文件，在 manifest 中定义新增改装，不让 loader 和校验各读一份规则。 |

**规范：** [AGENTS.md](../AGENTS.md) 的 ID 引用、校验、外部支出约束照常；内容题材只承接[文案规范第六章](./文案设计与风格规范.md#六题材与安全边界)。禁止血腥、低俗、民族对立、恶意丑化历史人物／英烈、真实迷信能力、赌博细节、自伤暗示、夸大医药。用虚构小人物的荒诞处境收尾，系统字段仍叫 `DeathDef`／`deathId`，玩家主界面称「退场」「结局」，不把历史受害者当段子。不继承「喇叭只能当品牌」「只能写安全提醒」等旧约束。

## 2. 唯一规则口径

### 2.1 30 幕与队列

- 新档 CTA **带喇叭穿越** → 同步落盘第 1 幕 `N_A_LOUDSPEAKER_OPEN`；身份 `name`、地区、岁数及一句 `intro` 折进首卡，不经独立页。首卡固定收益／代价，无 `risk`、无劫持、无注入；三种喊话全部可试，不要求先喊才能过。第 1 幕成功后先显示完整结果，再开目标第 **2 幕**补给。基础后续补给仍在 **6／14** 幕；满槽跳过补给，不占幕、不丢 Boss。
- `turn` 为**当前牌的序号**（补给时为将要出的牌）；首次存档 `turn=1`。幕区间 `1–10 / 11–20 / 21–30`，史年沿用 `syncTurn` 插值，Boss 精确取表中年份。补给、查看、换牌不算结算；第 30 张成功结算后通关；伤害、卡式退场和救援按 §2.3。每次从已结算牌向后统一调用 `advanceAfterChoice`：先判胜，再 `syncTurn`，再有槽则补给，否则发牌；激励复活使用同一入口。`ended.turnsSurvived` 沿用终局 `run.turn`（包括致退场牌），玩家文案写「撑到第 X 幕」。
- 发牌优先级：**固定首卡／当幕 Boss > 当前短剧下一拍 > 羁绊金牌 FIFO > 普通池**。普通池遵守条件、幕、区、冷却、`maxPerRun`；只在合法候选全部处于冷却时降级冷却，不绕过其他条件。可介入普通牌权重为 `weight × 首个可用介入奇物的 hijackWeightMultiplier`，缺省为 1，原 8 件初稿由 1.8 降到 1.25。Boss 为固定非金牌且无门槛；禁止任何注入／换牌改变 Boss 位次。
- 短剧根牌是普通池牌，`maxPerRun:1`，仅 `3≤turn≤18` 且队列空时抽出；尾牌 `injectionOnly:true`、`weight:0`、`maxPerRun:1`。`arc.beat` 后继必须为同 `id` 下一幕；普通 L/R、全部三种 M、任意可用劫持的成功分支都沿同一条拍序推进。每次只注入紧邻下一拍，置队首，旧 Boss 可插播、补给不消耗实际牌位。`condition` 读取进度旗；校验器及恢复校验核对资格、旗、重复 ID、队列容量；遇非法引用或不可能状态打结构化错误而非偷偷塞默认牌。
- 羁绊仍在领取奇物／成功喊话后按配置顺序激活一次，触发称号、倍率和金卡；新旧 `ComboDef.injectCardIds` 只引用本人所有的金牌。以“从下一次可发牌位置至 30 幕的非 Boss 牌位”计预算：扣除排队金牌与已开的短剧**全部未上桌幕数**（不是只扣队首），剩余够整组金牌才入队；不够只给效果和称号，结果／领物提示注明「本局来不及加演」。普通短剧不能被羁绊挤掉；死了就结束，不为追支线延长局数。
- `cardHistory/cardCounts` 保持**发出**语义，包括烧掉的旧牌；同图同牌重复案按 `${runId}:c:${cardHistory.length}` 区别，每次新发增加序号。烧牌排除当前牌、其他短剧根与所有固定／注入牌，用该幕普通池的规则重抽一次；无不同合法候选则不让烧，不消费。所有随机与顺序以实际提交为准，浏览／拖动／播动画不抽随机数。

### 2.2 喇叭与四维

| 模式 ID／按钮 | 行为与定位 | 实现 |
| --- | --- | --- |
| `clearance`／清仓甩卖 | 把排队、调货、应付差事喊成秒杀摊；主要在银粮和人脉之间换账，赚而欠人情、或花粮换脱身。 | 短促节奏、价签气泡；不许所有卡都是加银粮。 |
| `dance`／广场舞领拍 | 用原创口号和节拍接管队形；聚人也能散场，常用体魄/人脉换秩序。 | 三环声波＋构图移位；无授权歌曲、无真音量惊吓。 |
| `pitch`／甲方画饼 | 当众重新定义交付、期限和背锅人；常在官威和银粮之间调仓。 | 汇报分镜＋红章；承诺可能成为短剧后续伏笔，不是暴力威吓。 |

- 三模式首局都可切换，都是独立第三路径（一次只提交一种）；打开／关起／换选项不耗电。基础 `initialCharge=1, maxCharge=2, chargeIntervalCards=6`。每张**未使用喇叭且继续游戏**的已结算牌推进 1 格充电进度（例外：道具/羁绊 §5），满 6 进度换 1 电，达到上限清空进度，不囤溢出。完成一嗓子扣 1 电、不涨进度。取消、换牌、领物、看预览不推进，失败牌即使复活也不补记充电进度。空电能进同一模式弹层了解缺电，不出现可点击的付费伪按钮。移除 `crisisLowThreshold/HighThreshold`、`megaphoneActiveThisCard` 与旧单一模式字段。
- 选项查表是 `card.megaphoneOverrides[mode]` → 按 `card.tags` 第一个匹配 `content.megaphone.modes[mode].fallbackTemplates` → 该模式 `defaultFallback`。每个模式的标签模板至少覆盖当前 13 标签（见 `megaphone.json`），低频卡也应有和场景相关的喊词与代价；禁止拿三个文案共用一份 Δ。短剧根／中间拍的三模式必须显式配在卡上（不能吃掉旗和后继）。引导、高频和所有 Boss 见 §4。
- 内部精确键仍为 `physique/silver/network/authority`；统一玩家用语 **体魄／银粮／人脉／官威**。所有局内值/净 Δ 为整数，0、100 均终止；1–12／88–99 显示低／高危险，不能靠颜色独自提示。角色在上界的滑稽压力分别是逞能过载、资源挤兑、人情超载、权责失控；低界分别是靠不住、交不起、叫不来、说不算。
- 基线身份初值 `(体,粮,脉,威)`：`ID_SHANBEI_REFUGEE (56,44,55,45)`、`ID_CAPITAL_SOLDIER (54,45,44,57)`、`ID_JIANGNAN_GENTRY (44,58,47,51)`；各总和 200，无额外加值；`avatarKey` 依次为 `farmer`、`soldier`、`scholar`。新身份见 §5.3。
- 普通裸牌每个选项至少触动 2 项，常规 `|Δ|=4–18`、收益／代价成对；最多一项 `|Δ|≥20`（风险成功牌允许 22）。起稿配平各 `(act,region)` 中 `(L+R)/2` 的按权重裸均值，每维 `[-1,+1]`；先看满 50、三种开局或合法条件桶，另报告实际发牌后的应用均值，勿用天然互斥牌掩盖偏置。每个幕／地区普通池每维至少有 4 个正向和 4 个反向可选分支 `|Δ|≥10`，8 Boss 的主要同向压力各负责一个不同边界。
- 出牌分三类配初稿：约 **55% 对冲**（如 L `(+8,-11,+5,0)`、R `(-10,+14,-4,0)`）；**25% 同压二选**（如 L `(0,-8,+17,-5)` 与 R `(-10,+6,+11,0)`，要用喇叭、别的牌或构筑排掉上冲压力）；**20% 贪心／伏笔**。这三个比例按**发牌**看，调参允许各 ±8pp，不按 JSON 行数充数。每种同压牌至少一条未触边的中位数可行解，不能设计成全分支必退场。基础充电抑制兜底常驻，强危机与高位收益施加同等压力。看到某边独大，先拆 `base / mega / hijack / relic / combo / boss` 实际净 Δ 和首次向边缘移动，再调相关卡、同压权重或喇叭成本，不改单一死亡判定遮数据。

### 2.3 单张牌结算先后

1. 校验当前卡实例、互斥状态和资源条件。按配置顺序取首个可用劫持（持物、满足 `requiresComboId`），仅匹配其 `side` 时替换 L/R；M 不叠劫持，只花 1 格电。`projectChoice` 是同源纯预测；不读未来牌／风险 PRNG 值，不扣费。
2. 从**结算前**的属性、旗算 `risk.when`。不满足不掷；满足且 `chancePct=100` 确定触发，`1..99` 才用专门风险流 `uniformInt(0,99)<chancePct`。命中：只应用 `failureDelta` 并夹值，发失败结果，跳过成功分支收益、被动、加旗、注入；仅短剧末拍执行该分支的 `removeFlags`，校验限定为本线进度旗和临时承诺旗。`triggerEdge:'card'` 优先，不再用数值抢死因。风险是连签、囤货、申报或伏笔后果，不出现博彩画面或教程；触发线索在选前可读，精确概率由手电适用标签显示。
3. 未命中风险：基础 Δ → 按**指标和符号**套奇物、羁绊标签倍率（负向合并下限 0.60，正向合并上限 1.30）→ 加条件／周期 `add_delta` → 锁定维净变化归零 → 对合计 Δ 四舍五入（半值远离 0）→ **一次**夹到 `[0,100]`。周期按 `turn % every === 0`、读取结算前的值；首幕无道具。非概率预览和结果使用同一结算，不先夹再给周期奖励偷偷翻越上限；锁定消耗一格有效寿命，包括失败牌，失败牌的 `failureDelta` 也不改该维，仍不能挡住卡式退场。
4. 只有**唯一边界为体魄 0**且抗生素还有 1 余量时，自动耗 1、最终体魄设 24（从 0 拉回 24，不提前触碰其他维）；不是广告复活，不挡多维同时触边、100 上界和卡式退场。其余同时触边按**夹值前越界距离最大**取死因，相同按共享四维顺序；报告里保留所有触边候选供仿真归因。存 `delta = 最终 stats − 结算前 stats`，飘字用这份净值，不显示原始/中途的虚假得失。
5. 成功分支的旗（先加后删）、后继和羁绊提交后才决定下一节点；触边而非卡式失败也保留成功分支已发生的剧情，复活可承接。第 1 幕无退场，其他幕只在允许激励复活且 `!revivedOnce` 时存 `pendingRevive`，否则立即结局。复活把所有触边值改为 25／75；纯卡式退场则各维夹至 `[20,80]`，有触边时其他维不改；补 1 电、夹上限，复活不重打／重复结算致死牌，不再二次抗生素。第 30 幕复活直接胜利，与现行推进语义一致。

## 3. Phase 2 发布给 Phase 3／4 的类型边界

下列类型以 [`types.ts`](../src/reigns/types.ts) 为基准，**未列字段保留**，标明替换项不是做兼容别名。`SwipeCondition`、`StatDelta`、`SwipeStats`、`RegionId`、`MegaphoneOverride`、`TitleDef`、`DeathDef` 沿用，其中 `MegaphoneOverride.choice` 用新版 `SwipeChoice`。`RelicHijackRule` 保留 `relicId/side/overrideChoice/hintBanner/requiresComboId`，删除 `consumeCharge`。`ComboDef` 保留既有字段，`ComboEffects.guardTags/boostTags` 改为下列有 `stat` 的类型。常量可同置 `types.ts`，不要在 `view/share/validator` 复制字典。

```ts
export const SWIPE_STATS = ['physique', 'silver', 'network', 'authority'] as const;
export const SWIPE_STAT_LABELS: Readonly<Record<SwipeStat, string>> = {
  physique: '体魄', silver: '银粮', network: '人脉', authority: '官威',
};
export const MEGAPHONE_MODES = ['clearance', 'dance', 'pitch'] as const;
export type MegaphoneMode = typeof MEGAPHONE_MODES[number];
export const PORTRAIT_KEYS = ['edict', 'magistrate', 'clerk', 'merchant', 'farmer', 'doctor', 'patrol',
  'soldier', 'kid', 'bandit', 'taoist', 'beggar', 'craftsman', 'scholar'] as const;
export type PortraitKey = typeof PORTRAIT_KEYS[number];
export type Expression = 'neutral' | 'panic' | 'sweat' | 'smirk' | 'blank' | 'shout';
export type Act = 1 | 2 | 3;
export type CardSide = 'left' | 'right';
export type ChoiceAction = { side: CardSide } | { side: 'megaphone'; mode: MegaphoneMode };
export type InteractionKey = string;
export type StatEdge = { stat: SwipeStat; edge: 'min' | 'max' };
export type ArcId = 'glue' | 'corn' | 'flash' | 'duck' | 'bowl' | 'notice';

export interface ChoiceRisk {
  kind: 'overreach' | 'foreshadow';
  when: SwipeCondition;
  chancePct: number; // integer 1..99 for overreach, exactly 100 for foreshadow
  deathId: string;
  warning: string;
  failureText: string;
  failureDelta: StatDelta;
}
export interface SwipeChoice {
  label: string;
  delta: StatDelta;
  resultText: string;
  previewHint?: 'normal' | 'hidden'; // 隐大小，不隐藏方向、退场风险和已触发伏笔
  resultExpression?: Expression;
  addFlags?: string[];
  removeFlags?: string[];
  injectCardIds?: string[];
  risk?: ChoiceRisk; // 替换 deathId；不得同卡同侧保留无条件死亡
}
// SwipeCardDef：替换 portraitKey 类型与 megaphoneOverride，加其余三项。
export interface RouteACardFields {
  portraitKey: PortraitKey;
  megaphoneOverrides?: Partial<Record<MegaphoneMode, MegaphoneOverride>>;
  expression?: { idle: Expression; left?: Expression; right?: Expression;
    megaphone?: Partial<Record<MegaphoneMode, Expression>> };
  injectionOnly?: true;
  arc?: { id: ArcId; beat: 1 | 2 | 3 | 4; length: 3 | 4 };
}
export interface MegaphoneConfig {
  name: string;
  initialCharge: number;
  maxCharge: number;
  chargeIntervalCards: number;
  modes: Record<MegaphoneMode, {
    name: string; description: string;
    fallbackTemplates: Record<string, MegaphoneOverride>; defaultFallback: MegaphoneOverride;
  }>;
}
export type TalentId = 'TAL_A_CAP' | 'TAL_A_HEADSTART' | 'TAL_A_DRAFT_REFRESH' | 'TAL_A_EXTRA_SLOT'
  | 'TAL_A_GATE_CLERK' | 'TAL_A_MARKET_MC';
export type TalentEffect = { kind: 'charge_cap'; amount: 1 } | { kind: 'initial_charge'; amount: 1 }
  | { kind: 'free_draft_reroll'; amount: 1 } | { kind: 'extra_starter_pick'; amount: 1 }
  | { kind: 'unlock_identity'; identityId: string };
export interface TalentDef {
  id: TalentId; name: string; summary: string; cost: number; requires: TalentId[]; effect: TalentEffect;
}
export interface ReignsManifest {
  schema_version: 2;
  content_id: 'reigns_ming';
  content_version: string; // 0.4.0-route-a；行为或内容再改必须更新
  total_cards_target: 30;
  opening_card_id: string;
  relic_draft_turns: [2, 6, 14];
  boss_schedule: Array<{ turn: number; card_id: string; year: number; act: Act }>;
  talents: TalentDef[];
}
export interface GuardTag { tag: string; stat: SwipeStat; scaleNegativeDelta: number }
export interface BoostTag { tag: string; stat: SwipeStat; scalePositiveDelta: number }
export interface RelicPassiveHooks {
  guardTag?: GuardTag;
  boostTag?: BoostTag;
  charges?: { initial: number; max: number; label: string };
  hijackWeightMultiplier?: number;
}
export type RelicRule =
  | { kind: 'precise_preview' }
  | { kind: 'risk_scan'; tags: string[] }
  | { kind: 'protect_edge'; stat: 'physique'; edge: 'min'; restore: 24 }
  | { kind: 'redraw_normal' }
  | { kind: 'lock_stat'; commits: 2 }
  | { kind: 'add_delta'; when?: SwipeCondition; tags?: string[]; every?: number;
      mode?: MegaphoneMode; delta: StatDelta; toast: string }
  | { kind: 'pickup_charge'; amount: 1 }
  | { kind: 'charge_progress'; tags: string[]; amount: 1 };
export type VectorRelicIcon = 'tape_measure' | 'radio' | 'rubber_stamp' | 'thermos' | 'carbon_paper'
  | 'tally_counter' | 'insulated_bag' | 'spare_cell' | 'folding_sign' | 'earplugs';
// RelicDef 加 shortName、rules；icon 旧 art/items/*.png 或 `vector:${VectorRelicIcon}`。
// IdentityStarterDef 加 avatarKey: PortraitKey；锁定身份由 manifest.talents 的 unlock_identity 唯一确定。
export interface RelicRulesFields { shortName: string; rules?: RelicRule[] }
export type RelicAction = { kind: 'redraw_normal'; relicId: string }
  | { kind: 'lock_stat'; relicId: string; stat: SwipeStat };
export type RelicActionView = { action: RelicAction; enabled: boolean; reason: string | null };

export interface ReignsChallengeInvite {
  version: 3; contentVersion: string; seed: number; identityId: string;
}
export interface RunRules {
  unlockedRelicIds: string[]; // 开局固化，排序、去重；挑战固定初始10件
  talentIds: TalentId[];       // 开局固化；挑战[]
}
export interface DraftState {
  turn: 2 | 6 | 14;
  offers: string[];
  picksLeft: 1 | 2;
  picksMade: 0 | 1;
  rerolled: boolean;
  rewardUsed: boolean;
}
export interface ChoiceOutcome {
  key: InteractionKey;
  cardId: string;
  turn: number;
  action: ChoiceAction;
  speakerName: string;
  portraitKey: PortraitKey;
  expression: Expression;
  resultText: string;
  delta: StatDelta;
  statsAfter: SwipeStats;
  kind: 'standard' | 'highlight' | 'peril';
  notes: string[]; // 道具、余量、羁绊通知；不得并入主笑点 resultText
  deathId: string | null;
}
export interface FeedbackView { outcome: ChoiceOutcome; next: 'card' | 'draft' | 'revive' | 'ending' }
export type RngState = { algorithm: 'mulberry32-v1'; state: number; draws: number };
export interface SwipeRunSnapshot {
  version: 2;
  runId: string; seed: number;
  prng: RngState; draftPrng: RngState; riskPrng: RngState;
  identityId: string; region: RegionId; act: Act; turn: number; totalTurns: 30; year: number;
  rules: RunRules;
  stats: SwipeStats;
  relics: string[]; relicCharges: Record<string, number>;
  activeCombos: string[]; earnedTitleIds: string[]; flags: string[];
  megaphoneCharge: number; megaphoneChargeProgress: number; usedMegaphoneCount: number;
  emergencyRechargeUsed: boolean;
  cardHistory: string[]; cardCounts: Record<string, number>; pendingInjectedCards: string[];
  currentCardId: string | null;
  draft: DraftState | null;
  redrawnThisTurn: boolean;
  statLock: { stat: SwipeStat; remaining: 1 | 2 } | null;
  freeDraftRerolls: 0 | 1;
  revivedOnce: boolean; pendingRevive: PendingReviveState | null;
  challengeSource: ReignsChallengeInvite | null;
  lastOutcome: ChoiceOutcome | null;
  ended: SwipeEndingSummary | null;
}
export interface ReignsCodexSnapshot {
  version: 2;
  runsCompleted: number; victories: number; bestTurns: number; totalTurns: number; reputation: number;
  unlockedDeaths: string[]; unlockedRelics: string[]; unlockedCombos: string[]; unlockedTitles: string[];
  unlockedTalentIds: TalentId[];
}
export interface LegacyEndingRecord {
  runId: string; seed: number; identityId: string; summary: SwipeEndingSummary;
}
export interface RunReadResult {
  status: SaveReadStatus; run: SwipeRunSnapshot | null; legacyEnding: LegacyEndingRecord | null;
}

export type DeltaTraceStep = {
  source: 'base' | 'hijack' | 'megaphone' | 'relic' | 'combo' | 'lock' | 'rounding' | 'clamp' | 'protect_edge';
  id?: string; delta: StatDelta;
};
export interface ChoiceProjection {
  successStats: SwipeStats;
  successDelta: StatDelta;
  successEdges: StatEdge[]; // 已扣除被一次性护持救回的唯一体魄低界
  protectedBy: string | null;
  scriptedDeathPct: number; // 已判定前置条件，0..100；UI 不可直接用于展示
  trace?: { steps: DeltaTraceStep[]; rawEdges: StatEdge[] }; // 仿真按需启用；不入档、不下发 UI
}
export type ChoiceImpact = { kind: 'exact'; delta: StatDelta }
  | { kind: 'signal'; marks: Partial<Record<SwipeStat, { direction: 'up' | 'down'; size: 'small' | 'large' | 'hidden' }>> };
export interface ChoiceView {
  label: string;
  impact: ChoiceImpact;
  boundary: StatEdge[];
  risk: { warning: string; armed: boolean; chancePct?: number } | null;
  protectedBy: string | null;
}
export interface ActiveCardView {
  key: InteractionKey;
  card: Pick<SwipeCardDef, 'id' | 'arc' | 'isBoss' | 'yearLabel' | 'tags' | 'speakerName' | 'portraitKey' | 'prompt' | 'expression'>;
  isGolden: boolean;
  left: ChoiceView; right: ChoiceView;
  activeHijack: { relicId: string; relicName: string; side: CardSide; banner: string } | null;
  megaphone: Record<MegaphoneMode, { line: string; choice: ChoiceView }>;
  charge: number; chargeMax: number;
  relicActions: RelicActionView[];
}
export type ReignsRewardPlacement = 'revive' | 'draft_offer' | 'megaphone_recharge' | 'double_reputation';
export type RewardRequest = { placement: 'draft_offer'; key: InteractionKey; option: 'reroll' | 'take_all' }
  | { placement: Exclude<ReignsRewardPlacement, 'draft_offer'>; key: InteractionKey };
export type RewardOffer = { request: RewardRequest; status: 'ready' | 'no_inventory' | 'claimed'; reason: string | null };
export type ShownSurface = { kind: 'home' } | { kind: 'first_card'; key: InteractionKey }
  | { kind: 'reward_offer'; request: RewardRequest };
export interface DraftView { key: InteractionKey; state: DraftState; canFreeReroll: boolean }
export interface TalentView { id: TalentId; status: 'owned' | 'ready' | 'locked' | 'unaffordable' | 'read_only'; missing: TalentId[] }
// SwipeAppSnapshot 去掉 rolledIdentity，screen 只允许 home | game；overlay 增加 megaphone。
// 以下为新增的只读派生值；原有 saveStatus、busy、notice、run、content 等保留。
export interface RouteAAppFields {
  identity: IdentityStarterDef | null;
  legacyEnding: LegacyEndingRecord | null;
  activeCard: ActiveCardView | null;
  feedback: FeedbackView | null;
  endingReport: ReignsBulletinModel | null;
  draft: DraftView | null;
  talents: TalentView[];
  rewardOffers: RewardOffer[];
}
```

**方法切换（声明为契约，非 Phase 1 代码）：**

```ts
export interface InitialRunOptions { runId: string; seed: number; identityId: string; rules: RunRules; challengeSource: ReignsChallengeInvite | null }
export interface RouteAEngineMethods {
  rollIdentity(seed: number, content: ReignsContentBundle, talents: readonly TalentId[]): IdentityStarterDef;
  createInitialRun(options: InitialRunOptions, content: ReignsContentBundle): SwipeRunSnapshot;
  buildActiveCardView(run: SwipeRunSnapshot, content: ReignsContentBundle): ActiveCardView | null;
  projectChoice(run: SwipeRunSnapshot, action: ChoiceAction, content: ReignsContentBundle,
    withTrace?: boolean): ChoiceProjection | null;
  applyChoice(run: SwipeRunSnapshot, key: InteractionKey, action: ChoiceAction, content: ReignsContentBundle,
    allowPendingRevive: boolean): SwipeRunSnapshot;
  pickDraftRelic(run: SwipeRunSnapshot, relicId: string, content: ReignsContentBundle): SwipeRunSnapshot;
  rerollDraftOffers(run: SwipeRunSnapshot, content: ReignsContentBundle, source: 'free' | 'reward'): SwipeRunSnapshot;
  takeAllDraftRelics(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot;
  useRelic(run: SwipeRunSnapshot, key: InteractionKey, action: RelicAction, content: ReignsContentBundle): SwipeRunSnapshot;
  chargeMegaphoneFromReward(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot;
  reviveRun(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot;
  finalizePendingDeath(run: SwipeRunSnapshot, content: ReignsContentBundle): SwipeRunSnapshot;
}
export interface RouteAControllerMethods {
  startNewRun(seed?: number): void;
  startChallengeRun(invite: ReignsChallengeInvite): void;
  openMegaphone(key: InteractionKey): void;
  swipeCard(key: InteractionKey, side: CardSide): void;
  useMegaphoneChoice(key: InteractionKey, mode: MegaphoneMode): void;
  useRelic(key: InteractionKey, action: RelicAction): void;
  ackFeedback(key: InteractionKey): void;
  reportSurfaceShown(surface: ShownSurface): void;
  pickDraftRelic(key: InteractionKey, relicId: string): void;
  rerollDraftForFree(key: InteractionKey): void;
  declineRevive(key: InteractionKey): void;
  openLegacyEnding(): void;
  watchReward(request: RewardRequest): Promise<void>;
  buyTalent(id: TalentId): void;
}
```

- `SwipeEngine` 实现对应静态方法，移除 `resolveChoice` 别名、`activateMegaphone`。所有无效／过时动作返回原快照，不推进 PRNG、不发效果。新局 seed 固化为 uint32，显式传值超范围报无效；本地生成值在入参处归一化。`createInitialRun` 的 `runId` 由控制器生成（同 seed 重开用时间戳＋进程序号，图鉴以 `runId` 去重）；身份池按内容 ID 的字典序筛出，标准局在 3 个默认＋已解锁身份中等权。挑战只取邀请 `identityId`。牌、补给、风险三条 Mulberry32 流初值分别 `(seed>>>0) ^ 0x00000000 / 0x9e3779b9 / 0x85ebca6b`（结果统一 `>>>0`），恢复各自 state／draws；身份独立取 `(seed>>>0) ^ 0xc2b2ae35`，不挤占发牌流。看广告自身不抽随机；刷新成功后才抽新候选。
- `SwipeControllerPort` 用上表替换旧 `confirmIdentity`／三个 `watch…Reward`、原签名的 `swipeCard` 等；保留订阅、继续、覆盖确认、图鉴/声音/奇物详情、存档失败恢复、分享、`unlockRelic`、`notify/dispose`。`openOverlay` 负责普通层，不允许绕过 `openMegaphone(key)`／`runForOverlay` 直接打开奖励；`busy` 期间禁跨层、返回、切局和重复点击。键定义：卡 `${runId}:c:${cardHistory.length}`、补给 `${runId}:d:${turn}`、复活 `${runId}:r:${turn}`、终局 `${runId}:e`。补给在同一 key 内刷新或换候选，由最新快照和 `offers.includes` 验证选择；奖励回调还比对 epoch 和启动时对象/目标键。
- `projectChoice` 给 Phase 4 无掷点的真实成功净值和当牌概率；UI 只能读 `ChoiceView`。普通预览为 `±`＋大小（`|Δ|≥10` 为大，`previewHint:hidden` 仅隐藏大小）；计算器拥有后对 L/R/M 暴露精确成功净值，明确风险命中不是同一个结果。`boundary` 和 `protectedBy` 总显示能落到的已知边界／可用兜底；手电仅在指定标签上展示**已武装风险**的精确几率；100% 伏笔任何人都显示「兑现旧承诺就会退场」。
- `SwipeUiEvent` 删除旧 `swiped`（被 `choice_committed` 替换）和 `megaphone_activated`（开层不是已喊）；新事件 `{kind:'choice_committed'; outcome: ChoiceOutcome}`、`{kind:'relic_used'; action: RelicAction}`、`{kind:'talent_purchased'; talentId: TalentId; cost:number}`、`{kind:'reward_granted'; request:RewardRequest}`。保留 `card_drawn/relic_picked/combo_activated/relic_unlocked/revived/died/victory/bonus_reputation_claimed`；`draft_rerolled` 加 `source:'free'|'reward'`。一笔状态只提交一次；事件通知不能反向写游戏状态。

## 4. 内容施工图：先让名场面成立

**整包改写范围：** 90 张现有卡逐 ID 改写正文、左右、劫持、喊话和成功／失败后果；保留史年、地名和所有原 ID。新增 1 开局、15 短剧续牌、4 羁绊金牌，总计 **110 张**。用三拍写常规牌：古人提出一件具体麻烦 → 玩家用现代话术抢走解释权 → 别人真照办、玩家收回意料之外的代价。严禁把旧「核对／分工」换一层网络词就交稿。审词按 ID 核对行为和数值，所有历史事件的笑点只写虚构摊主、书吏、玩家的组织方式，不改史实、不影射真实受难者。

**第 1 幕 `N_A_LOUDSPEAKER_OPEN`：**「你踩着唢呐声掉进明末。衙役把你的喇叭当成了传令筒。」`portraitKey:'soldier'`、`expression.idle:'blank'`。L 请衙役代吆喝 `(-5,+4,-2,+5)` →「他第一声喊的是自己失职，忙把筒还你。」R 把筒收回怀里 `(+3,-4,+5,-4)` →「你说自己是修唢呐的，袖里偏传来一声试音。」三模式文案：清仓「传令筒清仓！误买官差的可以退！」`(0,+7,-4,-5)`；领拍「一二三，官差换边！别把我的袖子当队旗！」`(-4,-4,+7,+2)`；画饼「本次穿越先试营业，官差名额不在交付范围！」`(+4,-5,-5,+8)`。对应 `resultText` 分别落在「衙役退筒、摊主收份折价开张钱」「衙役真的换队、围观者带你出门」「衙役请你先签免催收告示」，不是同句收尾。

### 4.1 八张史事档期与三种喊词

向量一律 `(体,粮,脉,威)`；表内 L/R 是**成功**裸 Δ。M 每条都须有独立按钮文案、喊词、结果和对应 Δ。Phase 2 可按 §9 调数，不移节点、不删模式、不挪笑点对象。

| 回合／卡 ID／史事 | 普通抉择：起始数值与主压力 | 清仓甩卖 `clearance` | 广场舞领拍 `dance` | 甲方画饼 `pitch` |
| --- | --- | --- | --- | --- |
| 4 `B_1629_LOCKDOWN` 京师戒严 | L 接过九门差事 `(-10,+5,-5,+19)`；R 认领一扇门 `(+5,-11,+2,+14)`；**威↑** | 「搬粮袋不送门洞！门洞本来就免费！」`(-4,+7,-10,+8)` | 「左搬袋，右收脚！卡在门口的领拍！」`(+6,-9,-3,+5)` | 「诸位，今日只交付三尺路，粮袋不用写周报！」`(-5,-9,+7,-8)` |
| 9 `B_1633_DROUGHT_LOCUSTS` 旱蝗 | L 当天补粮 `(-7,-19,+9,0)`；R 拼车凑杂粮 `(+9,-14,-6,+4)`；**粮↓** | 「拼单差一斗！有杂粮的把柜台推过来！」`(0,+5,-9,-6)` | 「有粮拍一下，手上只有空斗的别跟拍！」`(-8,-6,+9,0)` | 「先交实物半斗，另一半不准画在账上！」`(0,-7,+6,+9)` |
| 13 `B_1636_CENTRAL_FAMINE` 中原旱荒 | L 抢着背种走 `(-19,+10,+3,-7)`；R 守到头锅开 `(-14,-9,+7,+9)`；玉米介入 R `(-8,-9,+6,+4)`；**体↓** | 「口粮一号窗！种粮没开团，别催发货！」`(-5,+8,-7,0)` | 「留种抬左边，开饭走右边！扛错袋的退回第一拍！」`(+7,-10,+3,-6)` | 「可交付一锅，不交付明年的地；写进验收单！」`(-7,-4,-8,+12)` |
| 18 `B_1641_LUOYANG_DISPATCH` 洛阳急报 | L 接满街转抄 `(-8,+7,+20,-5)`；R 代领串门问讯 `(+4,-10,+14,+9)`；**脉↑** | 「同一张告示不叠加！您转抄七遍还是一份！」`(-4,+5,-11,-7)` | 「识字领拍，不识字跟我走！墙不参加今日演出！」`(-6,-6,-6,+12)` | 「这不是七条新消息，是旧消息发了七个副本！」`(+5,-8,+7,+12)` |
| 22 `B_1642_YELLOW_RIVER` 黄河决口 | L 联名包新泊点 `(-7,+12,0,-22)`（见风险表）；R 花工夫改渡单 `(-12,-9,+6,-14)`；**威↓** | 「改靠东边，旧泊位不补差价！船夫认石阶！」`(+2,-11,-6,+9)` | 「认准石阶听拍子！船按先后靠，不评舞步！」`(-9,-6,+5,+5)` | 「只验船靠稳，谁也别让河水给申请盖章！」`(-3,-8,+1,+12)` |
| 25 `B_1643_CAPITAL_EPIDEMIC` 京师大疫 | L 包两院跑腿 `(+19,-11,+4,0)`；R 认四门值班 `(+14,+4,-7,+7)`；抗生素介入 L 改「请郎中排诊」`(+8,-8,+3,+3)`，不消耗保命余量；**体↑** | 「复诊号不加价！收二手号的，先问郎中认不认！」`(+6,-11,+9,-3)` | 「送饭跟左手，候诊看右手！郎中不负责领舞！」`(-8,+1,-5,+8)` | 「看诊由郎中签字，跑腿由我签——只签这一趟！」`(+7,-4,-5,+9)` |
| 28 `B_1644_CAPITAL_TRANSITION` 甲申易手 | L 暂挂歇业牌 `(+4,+8,-19,-8)`；R 重抄不留署名 `(-9,-6,-14,+9)`；**脉↓** | 「旧告示最后一次清栏！新版开市时辰不许凭猜！」`(-5,+9,-6,-9)` | 「念得清的站一排！把水迹念成官印的请坐下！」`(-7,-5,+14,+4)` | 「告示只有一个底稿！谁截图谁把时辰抄全！」`(+7,-10,-5,+7)` |
| 30 `B_1645_YANGZHOU_DISPATCH` 扬州急报 | L 接满渡口定钱 `(-9,+18,+7,-6)`；R 先验定钱再出船 `(+3,+13,-10,+9)`；**粮↑** | 「这趟先不收钱！多付的银粮挪去垫船钱！」`(0,-8,+8,-5)` | 「听声找渡口！上船站稳，鼓点是叫号不是催单！」`(-10,+8,-6,+3)` | 「船钱到岸验收，这回谁也别来签超额订单！」`(+7,+6,-5,-8)` |

### 4.2 高频常规卡：三种模式都必须有专属内容

硬名单是当前普通池 `weight >= 1.15` 的 **15 张**，整包校验另收新版 `weight>=1.15`；Phase 4 再收实测任一幕×地区普通发牌占比≥**8%** 的卡，即使 JSON 权重不高也补齐。每条下列喊词连到一条**不相同**的后果（多赚／多花／散场／背锅／进入下一拍），不是换皮复用。其它卡依 §2.2 保证三模式都有正确的笑点、代价、风险展示。

| 卡 ID／当场笑点 | 清仓甩卖 | 广场舞领拍 | 甲方画饼 |
| --- | --- | --- | --- |
| `N_GATE_SCHEDULE` 城门开在商户歇业时 | 「晚到的按早鸟价！门没开，脚别先排进去！」 | 「开门一拍，收门两拍！抢拍的自己报更次！」 | 「今天只开放一扇门，剩下八扇写进下期！」 |
| `N_CORN_TRIAL` 头一袋玉米已被喊成全城现货 | 「样品一穗！买十袋先等九袋长出来！」 | 「举种子的向前，举锅的后退！各站两排！」 | 「您签的是试种，不是让土地给您按月分红！」 |
| `N_GLUE_BOOT` 公印跟着袖子走 | 「印章连袖清仓！买家先问官差允不允许拆卖！」 | 「伸胳膊，收胳膊！谁来领拍，谁先把袖子让出来！」 | 「公印位置已迁移：袖口是临时办公区！」 |
| `N_GLUE_CASE` 502 空壳被卖成珊瑚 | 「一只塑料壳！包看，不包当传家宝！」 | 「猜珊瑚的往右，猜瓶盖的往左！摊主走中间退钱！」 | 「今天只交付外壳，那份‘传世’的估价您另找人签！」 |
| `N_FLASH_CHICKEN` 巡丁跟着三指脚印追鸡 | 「今日特惠：买一张脚印，赠嫌疑鸡本人一声叫！」 | 「一拍抬脚！三趾的不用学，直接到前排！」 | 「嫌疑鸡已到岗，口供暂不支持翻译！」 |
| `N_BOWL_PORRIDGE` 破口免费续杯 | 「缺一口赔一口！碗有缺口，勺子不跟着打折！」 | 「碗口齐拍！漏的先端稳，别把续杯续成水渠！」 | 「交付一碗粥，碗里存不住不算自动续订！」 |
| `N_LEDGER_DUCK` 一只鸭在三家账上同时营业 | 「鸭三只！多出来那只没上架，别抢！」 | 「鸭走左边，人走右边，嘎一声算一次点名！」 | 「同一只鸭不能兼三个差事，先解聘两个。」 |
| `N_PUBLIC_NOTICE` 告示只剩一个门字 | 「西门新开张！凭‘门’字来领一份完整地址！」 | 「看到‘东’就左拐！只看到‘门’的先别动！」 | 「店搬了，不是城门搬了。第一条写这个！」 |
| `N_MILL_QUEUE` 磨坊驴罢工不签交接 | 「磨盘拼单，推十圈送一碗面！驴不计销量！」 | 「圈数对上拍子！驴老师今天只看不领舞！」 | 「驴没辞职，它拒绝替我们签加班单。」 |
| `N_DRY_WELL_QUOTA` 第十一只桶谎称是空桶代表 | 「水按户算！桶多送不了水，桶先回去！」 | 「左一桶右一桶！举两桶的回去练单手！」 | 「第十一只桶可以列席，但不分第十一份水。」 |
| `N_SHIFT_ROSTER` 同名被排成两个人 | 「代班一份卖完了！第二份请去找我的重名兄弟！」 | 「点到两遍答一声！谁替我答第二声谁接班！」 | 「同一个人不是两个班次，复制名字不算扩编。」 |
| `N_MUTUAL_AID_LIST` 缺席的人都成了同意者 | 「帮工不是拼单免单！没签名的别替人下单！」 | 「到场的人跟拍！没到场的先别算进合拍！」 | 「缺席不等于同意，空白更不等于鼓掌通过！」 |
| `N_BOWL_DEPOSIT` 碗押钱比汤贵 | 「汤一份！押碗比汤贵的摊，直接卖碗吧！」 | 「一拍交碗，两拍退钱！谁只跳第一拍？」 | 「交付是汤，不是让喝汤的人资产变成一只碗！」 |
| `N_FLOOD_TALLY` 泡花的封条把六筐抄成六十筐 | 「六筐现货！纸上多写的五十四筐不发！」 | 「一筐跟一拍！封条字迹不参加合唱！」 | 「数不上的不写实收。今天不验收墨迹！」 |
| `N_BROKEN_STAMP` 公印缺角盖飞半间房 | 「公章缺角不打折！别买错一间半！」 | 「先看纸再抬手！第二拍盖歪的退回重来！」 | 「印缺一角，房还在。此项不接受按章拆屋。」 |

### 4.3 六条连续短剧：同一物件惹四种麻烦

统一序列：非末拍所有成功选择 `addFlags:[F_A_<KEY>_<beat>]`、`removeFlags` 清上一拍进度（首拍无旧旗）、`injectCardIds:[nextId]`；后继 `condition:{op:'has',collection:'flags',id:上一拍旗}`。末拍成功或伏笔退场清进度与临时承诺旗；称号用的回忆旗不参与排队，可以留到终局。复活不重播。每拍需有一个独立选择的交换成本。未带对应奇物时由 NPC 拿样品／道具上场，仅持有者有真正劫持，不让对白凭空给玩家装备。

| 短剧 / 拍数 | 首拍 → 下一拍 → 收尾（卡 ID 固定） | 局中可测试的反转 |
| --- | --- | --- |
| 胶住公印／4 | `N_GLUE_BOOT` 公印粘了衣袖 → `A_GLUE_2` 内监借你给箱牌「盖一下」 → `A_GLUE_3` 箱牌被当城墙工牌，全队请你打卡 → `A_GLUE_4` 要劝告他们签章只是贴牌，不是签终身工单。 | 首拍 R「挂印当招牌」多 `+14官威`、加 `F_A_GLUE_SIGNED`，告知「署名算亲自到场」。末拍 L「连墙面一并验收」在该旗存在时触发 `D_A_GLUE_PUNCHCLOCK`；R 找原签字人交接可退掉官威，少拿银粮。带 502 的 L 劫持与三模式都走第二拍，不默认加风险旗。 |
| 玉米秒杀／4 | `N_CORN_TRIAL` 一穗被订成一城 → `A_CORN_2` 搬来整袋，粮商嫌自己收的订金不是玉米 → `A_CORN_3` 巡价吏发现茶摊开始用玉米结账 → `A_CORN_4` 顾客打算用一锅爆米花给你付尾款。 | 首拍 R「印粮券收订」多 `+14银粮`、加 `F_A_CORN_VOUCHER`；末拍 R「全城按玉米兑付」有旗则触发 `D_A_CORN_CURRENCY`；L 改「凭单退订」有成本／卸粮压。旧玉米介入的 `N_CORN_DEAL` 注入切为 `A_CORN_2`，`N_CORN_DEAL` ID 仍保留在普通池。 |
| 三趾名捕／3 | `N_FLASH_CHICKEN` 见三趾脚印 → `A_FLASH_2` 手电一照，鸡影子比巡丁还高 → `A_FLASH_3` 巡丁请鸡来当顾问，鸡只肯在米袋上签脚印。 | 第二拍选择光圈照影（花体魄涨官威）或收巡班误会费（涨银粮掉人脉）；第三拍按掉队的巡丁签字才收回人情，模式可喊鸡、不能说手电透视。 |
| 全职兼职鸭／4 | `N_LEDGER_DUCK` 鸭凭一张印单拿三份工票 → `A_DUCK_2` 要求按嘎声排班 → `A_DUCK_3` 围观人学嘎混进工位 → `A_DUCK_4` 唯一真鸭把三张工票都当晚饭啄走。 | 第二拍左「让它上白班」写回忆旗 `F_A_DUCK_DAY`；末拍成功写 `F_A_DUCK_CLOSED`，只清进度旗。称号 `T_A_DUCK_DAY`「鸭班排到收工」：`category:'milestone'`、`requireVictory:true`、`condition:{op:'all',conditions:[两条 has(flags) 各查上述一旗]}`。未排白班、未演完或未通关都不发。 |
| 破碗会员／3 | `N_BOWL_PORRIDGE` 缺角破碗每口少一勺 → `A_BOWL_2` 伙计把缺口当会员孔，盖三张续杯券 → `A_BOWL_3` 顾客端着三只裂碗来合并终身会员。 | 兑现券会涨人脉、耗银粮；把续杯改成补漏摊会涨银粮、掉官威。破碗奇物只在低银粮有净值介入，不赠无限续杯。 |
| 半张告示发布会／3 | `N_PUBLIC_NOTICE` 地址被读成「往门走」 → `A_NOTICE_2` 东西门各自抢发公告 → `A_NOTICE_3` 老板承认两间铺都是他家的，原来只搬了一把椅子。 | 追加发布会花人情换官威；换回旧地址是银粮／官威换散场。末拍结案，不继续塞第四张。 |

**拍序例：** 第 8 幕 `N_GLUE_BOOT` 右→`F_A_GLUE_1`、`F_A_GLUE_SIGNED` 入档；第 9 幕 Boss 不消费队列；第 10 幕 `A_GLUE_2` 读旗；第 11 幕 `A_GLUE_3`；第 12 幕 `A_GLUE_4` 左才触发卡式退场。对照同 seed 首拍左走到末拍，比对无旗时不退场；在任一拍退出恢复，下一 ID、旗与后果不变。

### 4.4 38 个退场和 1 个通关：保留历史 ID，淘汰右侧必死

表内名称／墓志铭可直接进 `deaths.json`，结局必须与新的成功／失败分支成因一致；活人退场可写歇业、调任、失去参演资格，不使用戏谑真实死亡的代称。终局不按处境轻重讥讽百姓。

| 触发 ID | 红章标题 | 一句话墓志铭 |
| --- | --- | --- |
| `D_PHYSIQUE_MIN` | 到岗只剩签名 | 明明只替一班，最后连换班的也来找你签字。 |
| `D_PHYSIQUE_MAX` | 明末全能岗过载 | 别人干一份差，你一次举四只手，排班的全当真了。 |
| `D_SILVER_MIN` | 账本只剩封面 | 欠条没纸写了，掌柜只好请你把账本也抵了。 |
| `D_SILVER_MAX` | 银粮多到清不了仓 | 你是城里最大的粮户，也是唯一找不到空仓的人。 |
| `D_NETWORK_MIN` | 群里仅你一户 | 喇叭响遍一条街，回复全是你自己的回声。 |
| `D_NETWORK_MAX` | 全城喜宴总主持 | 一天八席，每席都说你是自家人，谁也没留你的椅子。 |
| `D_AUTHORITY_MIN` | 官印成了凳脚垫 | 衙门终于用上了你的章，用来垫那张摇晃的凳子。 |
| `D_AUTHORITY_MAX` | 被推上总管席 | 大家一齐请你做主，只因自己不想在账单上签名。 |
| `D_VICTORY_1645` | 喇叭有保修，人已到岸 | 你把最后一船人喊上岸，船夫还以为可以无理由退票。 |

下表 `p` 是满足前置时的 **卡式**退场概率；无前置时该侧按成功 Δ 结算，仍可能触边。28 张旧卡各有可用路径，固定分配 14 左／14 右；新增两伏笔各一侧。普通成对另一侧付出真实代价，别写成「诚实」「作死」的道德题。起始 `failureDelta:{}`；失败结果写玩家如何失去继续参演资格，不给到手收益，并与墓志铭不同句。保留原幕／地区／持物条件，若素材状态改名同步检验条件可达。

| 卡 / 死因 | 风险侧：前置、p、成功交换 | 红章标题／一句墓志铭 |
| --- | --- | --- |
| `B_1642_YELLOW_RIVER` / `D_DROWNING` | L：官威≤30，22%，包下新泊位收调度费（向量见 4.1）；没公文还包票，容易被撤经手资格。 | 渡口临时总调度／船都找到了新岸，唯独你的调度牌没找到新东家。 |
| `N_FLASH_CHASE` / `D_BANDIT` | R：人脉≥70，24%，接全班灯具代言 `(0,+18,+12,-13)`；同行欠旧单时翻车。 | 全城路灯代言人／你代言了满街灯笼，后来每家都找你报销灯油。 |
| `N_FLASH_DITCH` / `D_MOD_FLASHLIGHT_MISSTEP` | L：体魄≤30，18%，抢接夜路带队 `(0,+15,-8,+13)`；跟不上时队伍换领路人。 | 路标没等到你／你替每个岔口取了名，队伍给你留的是「原领队」。 |
| `N_CAMP_EPIDEMIC` / `D_EPIDEMIC` | R：体魄≤30，24%，包三班候诊叫号 `(-14,0,+8,+18)`；不给玩家做诊断或用药。 | 候诊叫号叫到自己／郎中喊到你的名字，走上前的是下一班值守。 |
| `N_WINTER_BRIDGE` / `D_FREEZING` | L：银粮≥74，18%，接包暖铺生意 `(+10,+15,-3,0)`；库存已满再允诺连订。 | 暖席订满了床没了／你替全桥订好暖位，只把自己的名字写在风口。 |
| `N_INN_FIRE` / `D_FAM_END_HOUSE_FIRE` | R：官威≥72，20%，灾后连签客栈退款 `(-8,+18,-6,+15)`；笑点在退款过度承诺，不让玩家进火场。 | 客栈退订总代理／客栈修好了，你还坐在外面给三年前的客人退押钱。 |
| `N_SEED_OR_SUPPER` / `D_MOD_CORN_HUNGER` | L：银粮≤24，24%，把余粮换优先供货权 `(-10,+18,0,+6)`；允许空手退场，非吃饭羞辱。 | 口粮换成长单／你提前订好了明年的饭，摊主问谁给今天这碗结钱。 |
| `N_CRUMBLING_WALL` / `D_CRISIS` | R：官威≥70，18%，卖旧墙外的招牌位 `(-8,+10,-8,+17)`；承诺过量被撤摊。 | 把墙卖成了广告位／每块招牌都挂上了，书吏唯独找不到能挂你名字的地方。 |
| `N_CORN_DRY_BANK` / `D_MOD_CORN_RUMOUR` | L：人脉≤30，20%，一个人承揽玉米展销 `(-6,+18,+8,-10)`；找不到经手人收尾。 | 玉米开播没人接班／你从头讲到收摊，唯一肯留到最后的是那袋样品。 |
| `N_GLUE_BEAM` / `D_MOD_GLUE_BEAM` | R：官威≥72，20%，替所有工班签外观验收 `(-10,+12,-6,+18)`；不示范承重用胶。 | 工头把你当签章／所有门牌都贴好了，工头叫你坐那儿专签返工单。 |
| `N_FLASH_CLAIMS` / `D_MOD_FLASHLIGHT_CLAIMS` | L：人脉≥75，22%，包排队演示 `(-6,+16,+13,-9)`；因退票挤兑出局，不描述人群受害。 | 演示卖成连场巡演／灯是手摇的，三百张票倒都要求自动续场。 |
| `N_CALC_RATION_COUNT` / `D_MOD_CALCULATOR_SHORTAGE` | R：银粮≤25，24%，预收差额做返程盘账 `(-7,+18,-7,+9)`；数字并非实粮。 | 把粮算进了屏幕／账里还有五十袋，车夫说他只拉得动长在地上的。 |
| `N_MED_NO_DIAGNOSIS` / `D_MOD_HEALER_DELAY` | L：体魄≤25，24%，同时接两处挂号 `(-9,+15,+5,-8)`；不自行诊治。 | 挂号柜台兼职到期／你把号码发到了明早，自己的休息得排到下次开张。 |
| `N_LIGHTER_OIL` / `D_MOD_OIL_DRINK` | R：人脉≥68，18%，把外用香壳做嗅香验收 `(+4,+12,+16,-12)`；只写味道与退货，不饮用或描述操作。 | 香气验收拖欠／盖章写的香已交付，退货单写的是鼻子没收到。 |
| `N_BOOK_BRIDGE` / `D_NAT_BOOK_SCROLL_BRIDGE` | L：官威≤26，20%，代签延期归书 `(0,+12,-10,+17)`；身份不足被暂停借阅。 | 借条吃掉了书架／借来的卷子还齐了，解释延期的纸又借空了半个架。 |
| `N_BOWL_PROPERTY` / `D_NAT_BOWL_PROPERTY` | R：人脉≥70，22%，兜揽全街破碗会员 `(-7,+15,+15,-8)`；回头客太多而撤招牌。 | 缺角续杯终身制／一只碗漏一勺，街坊拿了一街的碗回家请你补。 |
| `N_SILO_DUST` / `D_SILO_DUST` | L：银粮≤28，20%，账面打包一仓无实货 `(-4,+20,-8,+9)`；不涉进仓动作。 | 库房打包了空气／成交单按仓算，开仓时才知道仓门不算赠品。 |
| `N_FERRY_OVERLOAD` / `D_FERRY_OVERLOAD` | R：人脉≥70，20%，在岸接受超额候船预约 `(+4,+16,+11,-12)`；无超载操作。 | 船票卖到岸上／船早靠岸了，你的候船号还差两百个没念。 |
| `N_SNOW_PASS` / `D_SNOW_PASS` | L：体魄≥74，18%，自称能领四队绕山 `(+16,+8,-8,-6)`；安排不过来就交出领队牌。 | 雪天万能领路人／你都有四张差牌了，路口仍只有两只脚。 |
| `N_FOUL_WATER` / `D_FOUL_WATER` | R：官威≤28，20%，接清水配送全单 `(-9,+15,-4,+12)`；没有不安全饮水。 | 订水只收到桶／桶送得全城都有，掌柜只少承诺了最要紧的那样。 |
| `N_MARKET_CRUSH` / `D_MARKET_CRUSH` | L：人脉≥75，24%，一张开市券请来所有同行 `(0,+16,+15,-14)`；笑点在票与席位。 | 一张票请了全城／摊位只有一个，凭票来捧场的一个也不肯走。 |
| `N_ROOF_SLIP` / `D_ROOF_SLIP` | R：官威≥70，18%，签屋檐下迁货验收 `(-7,+16,-6,+14)`；没有上湿屋顶。 | 屋檐交付总监／瓦匠交的是干屋，你在热闹的交接仪式上淋到散场。 |
| `N_REED_SMOKE` / `D_REED_SMOKE` | L：人脉≤27，18%，接船户搬泊的传话单 `(-10,+17,+9,-5)`；不写进烟动作。 | 转泊通知失联／喇叭能喊两条街，送信人偏偏都在第三条。 |
| `N_CART_RUNAWAY` / `D_CART_RUNAWAY` | R：银粮≤28，22%，抢下全街运费垫单 `(-6,+20,-8,+8)`；只写付款翻车。 | 车没来，运费到了／第一辆车还没套上，收据已经赶在你前头下坡。 |
| `N_SLEEPLESS_WATCH` / `D_SLEEPLESS_WATCH` | L：体魄≤26，24%，把两班值守并成一人 `(-14,+12,0,+17)`；下一班领走牌子。 | 夜班写到天亮／换班表准备得最齐的人，没等到有人来接手。 |
| `N_CLOSED_GATE` / `D_CLOSED_GATE` | R：官威≥74，20%，替内外商户领一摞盖章 `(-9,+13,-11,+15)`；不涉及被困灾民笑料。 | 城门外办证代表／门内叫你是代表，门外问你拿的哪份介绍信。 |
| `N_GORGE_ROCKFALL` / `D_GORGE_ROCKFALL` | L：官威≤28，18%，包改道名单 `(-9,+14,+5,+17)`；调度资历不足则撤单。 | 改路没改署名／人人走到了新路，只有你的名字留在旧告示上。 |
| `N_SOUR_GRAIN` / `D_SOUR_GRAIN` | R：银粮≥74，22%，抢发陈粮退货券 `(+4,+19,-10,-6)`；不宣扬吃霉粮。 | 退货券比粮还多／陈粮一袋，退货券一车，掌柜把车也托给你了。 |
| `A_GLUE_4` / `D_A_GLUE_PUNCHCLOCK` | L：`F_A_GLUE_SIGNED`，100%，一并签墙面验收 `(-8,+17,-4,+20)`；无旗时是临时领工。 | 公印变成了工牌／想展示自己有官印，领班请你明天还带着来打卡。 |
| `A_CORN_4` / `D_A_CORN_CURRENCY` | R：`F_A_CORN_VOUCHER`，100%，照粮券兑全城 `(-6,+20,-10,+7)`；无旗可静默结清一桌。 | 玉米成了硬通货／人家来兑一袋零钱，你不得不现剥三穗。 |

## 5. 构筑与声望

### 5.1 18 件奇物（10 默认＋8 声望）

`unlockCost:0` 即默认开，全稀有度等权抽，稀有度描述机制复杂度，不当暗权重。奇物配置只有一份，以 `shortName` 替换 `view.ts` 内部表。前八复用 `public/art/items/*.png`；后十填写 `vector:` 图标（Phase 3 本地 Canvas 绘制）。`add_delta.tags` 是**任一**匹配、`mode` 只用于明确的喊话，`when` 与 `every` 都满足才触发；`charge_progress` 只对不喊的继续牌生效，合计额外最多 1。移除非数据驱动的全属性低位免扣。原 9 个消耗型劫持迁为无扣次介入并按交换成本改写，不占抗生素、502 或打火机的专用余量；原持物、羁绊与卡条件仍有效。明确卡式退场不被被动净值豁免。

| ID / 玩家名 | 稀有度 | 声望 | 机械效果（初始值） |
| --- | --- | ---: | --- |
| `CARD_MODERN_CORN` 玉米良种 | SSR | 0 | `add_delta every:5`，结算前银粮≤62 时 `+7银粮`；持有才可触发试种和 1636 的介入。不再无视市场水位定投。 |
| `CARD_MODERN_GLUE` 502 强力胶 | R | 0 | `lock_stat` 1 次（余量 1/1），确认锁任选一维，未来 **2 次实际结算**该维净值 0，利弊同锁；可跨补给、Boss，不阻止卡式退场；不叠加再锁。 |
| `CARD_MODERN_FLASHLIGHT` 手摇手电 | SR | 0 | `risk_scan`：`night_patrol/flood/craft` 看见武装风险的精确概率；普通大小预览不变。揭示伏笔而非照穿建筑。 |
| `CARD_NATIVE_BOWL` 粗陶破碗 | N | 0 | `add_delta tags:[market,famine]` 银粮≤24 时 `(0,+6,0,-4)`；不是通用免伤。 |
| `CARD_MODERN_CALCULATOR` 太阳能计算器 | SR | 0 | `precise_preview`：全部 L/R/M 精确数字（净成功 Δ）；不骰结果、不把暗坑变必过。 |
| `CARD_MODERN_ANTIBIOTIC` 抗生素与防疫手册 | SSR | 0 | `protect_edge` 1 次（1/1），规则见 2.3，郎中接班让玩家休养是游戏抽象；无真实疗效、剂量说明，不卖治百病。 |
| `CARD_MODERN_LIGHTER` 防风打火机 | R | 0 | `redraw_normal`（燃料 1/2）；把今天的普通牌盖「烧掉」换张，幕数、史年和电不动。不能烧固定牌、短剧、金牌；每幕全局限换 1 张。表现为纸面剪切与红墨，无操作教学。 |
| `CARD_NATIVE_BOOK` 蒙书与杆秤 | R | 0 | `guardTag accounting/silver`，银粮负 Δ ×0.75。 |
| `CARD_MODERN_TAPE_MEASURE` 卷尺 | R | 0 | `guardTag craft/physique`，体魄负 Δ ×0.70；图标 `vector:tape_measure`。 |
| `CARD_MODERN_RADIO` 老式收音机 | SR | 0 | `charge_progress`：`rumour/night_patrol` 不喊且继续的选择额外 +1 充电进度；图标 `vector:radio`。 |
| `CARD_MODERN_RUBBER_STAMP` 回执胶章 | R | 35 | `add_delta tags:[official]`，官威≥70 时 `(0,0,+3,-7)`；`vector:rubber_stamp`。 |
| `CARD_MODERN_THERMOS` 保温壶 | R | 45 | `add_delta every:4`，体魄≤45 时 `(+6,-3,0,0)`；`vector:thermos`。 |
| `CARD_MODERN_CARBON_PAPER` 复写纸 | SR | 55 | `add_delta tags:[accounting]`，人脉≤35 时 `(0,-4,+7,0)`；`vector:carbon_paper`。 |
| `CARD_MODERN_TALLY_COUNTER` 手按计数器 | SR | 65 | `add_delta every:4`，人脉≥60 时 `(0,0,-7,+4)`；`vector:tally_counter`。 |
| `CARD_MODERN_INSULATED_BAG` 保冷饭盒 | R | 75 | `guardTag epidemic/physique`，体魄负 Δ ×0.75；表现为送饭分流不是治疗；`vector:insulated_bag`。 |
| `CARD_MODERN_SPARE_CELL` 一号备用电池 | SR | 90 | `pickup_charge`，进包一次 +1 电、夹当前上限，无进度红利；`vector:spare_cell`。 |
| `CARD_MODERN_FOLDING_SIGN` 折叠号牌 | R | 105 | `add_delta tags:[travel,flood]`，官威≤25 时 `(-4,0,0,+7)`；`vector:folding_sign`。 |
| `CARD_MODERN_EARPLUGS` 隔音耳塞 | SSR | 120 | `add_delta mode:dance`，人脉≥65 时 `(+2,0,-8,0)`，把「领拍被包成主持」的涨幅拉下来；`vector:earplugs`。 |

**抽选／动作：** 以 `RunRules.unlockedRelicIds` 从未持有项用 `draftPrng` 抽 3 个不同 ID；刷新先从旧报价以外抽，不足再由旧报价补足，仅发生有效更换才扣次数。基础 3 槽、每轮拿 1；开局额外槽使第 2 幕拿 2，同一轮先点第一件、从剩两件点第二件，不重新抽；满槽后续跳过。领取用本轮 `offers` 顺序（全拿）或点击顺序（单选）；先全批入包、建余量/电池生效，再评估羁绊一次。局中详情的点选只发送 `RelicAction`，上游以 `enabled/reason` 和当前 key 守门。502 当前有锁时不可再锁；取消标的无消耗。烧牌不推进结算、充电、锁寿命、补给和风险流，只前移发牌流。

### 5.2 九个羁绊：规则收益 + 加演金卡

表内只列实际触发组合；前五保留 `titleId` 原值（`T_COMBO_`＋同后缀）。后四同名约定新增标题。所有金卡通过 `ComboDef.injectCardIds` 引用，已经激活的羁绊不再重复注入和发奖励。

| 羁绊 ID／新玩家名 | 条件（同局） | 效果 | 金卡 ID 与演出 |
| --- | --- | --- | --- |
| `COMBO_IRON_ABACUS` 两本账一张嘴 | 计算器＋蒙书与杆秤 | `boostTags accounting/silver` 正向 ×1.20 | `G_IRON_ABACUS_CHECK` 仓库一袋算成两袋 → `G_IRON_ABACUS_REFUND` 掌柜要求把多收的钱也算两遍再退。 |
| `COMBO_FIELD_DOCTOR` 热饭跑腿队 | 抗生素＋打火机 | `bonusRelicCharges` 打火机 +1（上限 2），`guardTags epidemic/physique` 负向 ×0.80；不增加保命次数。 | `G_FIELD_DOCTOR_TRIAGE` 候诊与送饭平行叫号 → `G_FIELD_DOCTOR_KITCHEN` 伙计把饭叫成了回诊号。 |
| `COMBO_MASTER_CRAFTER` 胶缝验收组 | 502＋手电 | `guardTags craft/physique` 负向 ×0.80 | `G_MASTER_CRAFTER_LATCH` 雕花把门闩卡在门外 → `G_MASTER_CRAFTER_TEST` 衙门验收先验手电照到谁。 |
| `COMBO_FAMINE_SAINT` 破碗爆米花 | 玉米＋破碗 | `guardTags famine/silver` 负向 ×0.80 | `G_FAMINE_SAINT_PORTIONS` 拿缺口碗当计量标准 → `G_FAMINE_SAINT_SHIFTS` 夜摊营业发现碗才是唯一的原料。 |
| `COMBO_STREET_STAR` 全街听你说 | 破碗或计算器＋至少喊 1 次 | 充电间隔 min(当前，5) | `G_STREET_STAR_PROOF` 卸门板证明米铺开门 → `G_STREET_STAR_FAQ` 客人开始拿卸下的门板当新柜台。 |
| `COMBO_BROADCAST_TEAM` 精准到一寸 | 收音机＋卷尺 | `boostTags official/authority` 正向 ×1.12；也会更快顶官威。 | `G_A_BROADCAST_TEAM` 量出告示不够三尺，只好把间距写进批准单。 |
| `COMBO_DRIFT_KITCHEN` 暖壶不送冷饭 | 保温壶＋保冷饭盒 | `guardTags weather/physique` 负向 ×0.80 | `G_A_DRIFT_KITCHEN` 同桌来了保热和保冷两组厨子，请你做冷热验收。 |
| `COMBO_PAPER_TRAIL` 人情留副本 | 回执胶章＋复写纸 | `guardTags accounting/network` 负向 ×0.80 | `G_A_PAPER_TRAIL` 三家拿的是同一张回执，都坚持自己拿的是正本。 |
| `COMBO_BATTERY_DANCE` 领拍不入群 | 电池＋耳塞 | 充电间隔 min(当前，5)，不与顶流叠减 | `G_A_BATTERY_DANCE` 领拍的人先看完了两遍手势，还在问音乐什么时候开。 |

### 5.3 穿越天赋与大喇叭改装

在图鉴工坊单列「改装」页；购买不可重复、不可透支、一次校验前置与余额后用图鉴备份／回读事务提交。对**下局**生效；局内打开工坊也不能改本局池和规则。`unlock_identity` 加入新局可随机抽到的开局身份，挑战接收访客身份另按 §8，不会替你存成永久解锁。六节点升完 **920** 声望，八件锁定奇物 **590**，总消耗 **1510**。按声望计算值展示，不能把这些数字显示成银粮。

| Talent ID／玩家名 | 前置 | 声望 | 收益 |
| --- | --- | ---: | --- |
| `TAL_A_CAP` 加一格电池仓 | 无 | 100 | 上限 2→3；不自动充满。 |
| `TAL_A_HEADSTART` 出厂多充一格 | `TAL_A_CAP` | 180 | 开局 1→2 电。 |
| `TAL_A_DRAFT_REFRESH` 补给退换单 | 无 | 120 | 每局一次免费换候选，任一未领取的补给可用；占本轮刷新位。 |
| `TAL_A_EXTRA_SLOT` 开机双口袋 | `TAL_A_DRAFT_REFRESH` | 230 | 最大携带 3→4；第 2 幕首次补给取两件，不给初始数值。 |
| `TAL_A_GATE_CLERK` 城门临时解说 | `TAL_A_DRAFT_REFRESH` | 140 | 加 `ID_CAPITAL_CLERK`（`R_CAPITAL`/`C_CLERK`, 1628, 20 岁, `clerk`，(55,43,49,53)）；一句开局「本该念更次，你先给城门念了退换条款。」 |
| `TAL_A_MARKET_MC` 路边兼职主理 | `TAL_A_GATE_CLERK` | 150 | 加 `ID_JIANGNAN_MC`（`R_JIANGNAN`/`C_MARKET`, 1628, 21 岁, `merchant`，(47,56,54,43)）；一句开局「你试着喊两声开市，三家摊把今日账本推了过来。」 |

结束 `reputationEarned = 已结算幕数 + (通关 ? 24 : 0) + 6 × min(3, 激活羁绊数)`。参与 1 幕后照实结算，最多 72 基础分，不靠拖广告给曝光；不重复发放终局收据。首个 35 点解锁可较早到手，工坊树需要多局目标；用同一张结束号外展示已得基础分、再得 `+X`、离可买节点还差多少。视频为加速选项，基础全部可玩、成功不能受库存影响，且不把双倍与转发绑定。Phase 4 输出最小首购、成品局声望 p50 与全开预计局数（由实测分布算，不先承诺）。

## 6. Phase 3：首 15 秒、结果层、漫画差分

### 6.1 首页到首个选择

| 参考时间／状态 | 用户看见什么 | 可操作与验收 |
| --- | --- | --- |
| 0–4 秒：主页可操作 | 大喇叭主视觉下方是唯一主 CTA「带喇叭穿越」。背包、工坊和设置降级到次入口。 | 干净档点击一次直接出现第 1 幕，**不等广告预载、临时图导出或可选素材解码**。可续档时主 CTA「继续穿越」，主动选新开才确认覆盖；收到挑战不是自动开局。 |
| 4–8 秒：第 1 幕 | 顶部一行身份／年份，正中衙役与传令筒梗；第一屏看全 L/R、喇叭入口与四维。 | 拖左/右和点等效按钮走同一 `swipeCard(key,…)`；喇叭点击展开三模式，各自先读笑话、收益方向和代价，再确认一种。默认可直接滑，不强做试喊。 |
| 8–12 秒：第一次结算 | 卡留一个反应镜头，一句结果，四维净变化从旧卡飞到 HUD。 | 仅在存档确认后演；一键「下一幕」略过停顿。可用触摸、鼠标与键盘走完全相同的状态。 |
| 12–15 秒：第 2 幕补给 | 「补给：拿一件继续」下摆三件卡，首屏读到各自一句规则；普通选取是主操作。 | 第一次出现三选一；视频次入口不盖住三件。选取落盘后打出第 2 张牌；未读完可停留，绝不按时限自动选。 |

时间是**已知任务下的体验预算**，不是阅读倒计时。Phase 3 用发行构建在 Web 移动视口与微信真机各录 ≥10 次清档轨迹，引导测试 P90：`launch → 首页可操作` ≤4s，`CTA → 首卡可操作` ≤1s，`launch → 首次已确认结算` ≤13.8s，`launch → 第 2 幕补给可操作` ≤15s；不把用户停读归为加载时长，不用注入脚本状态假装已过首幕。Web 的 `launchedAt` 在启动入口获取，微信沿用原生 bootstrap 传来的时戳。沿用 `reigns_run_start` 和 `reigns_first_choice`，后者在第一笔落盘后送 `elapsed_s`、`within_15s`（旧 `within_30s` 保留历史口径）。首帧已绘且命中区已注册后，由 `renderer` 调 `reportSurfaceShown`，控制器校验实际层与 key，再发 `reigns_home_ready`（每次启动一次）、`reigns_first_card_ready`（每局一次）；广告 offer 同理。线上漏斗另报真实玩家转化率，观测不证明因果。

### 6.2 结果不被下一张牌吞掉

1. `renderer` 在滑卡越阈松手时**立即**携当前 `key` 提交，点击／键盘同一路径。`controller` 调引擎，确认整份后继快照已落盘（含已结算的 `lastOutcome`、PRNG、后继牌/补给/复活/结局）。只有成功才发布 `choice_committed` 与 `FeedbackView`；出错只呈存档错误，不先飞走、加电或涨声望。
2. `feedback !== null` 时旧卡的发言人、`expression`、`resultText`、`delta`、`statsAfter` 是**唯一**结果来源；`kind` 决定红章／喇叭环／普通飘字，`notes` 明列奇物护住、充电、羁绊等可核对事实。暂停展示 `activeCard`、`draft` 和 `rewardOffers`，屏蔽开始拖动与后台点击。普通结果 850ms、高光或危机 1100ms 后允许自动推进；可立即点「下一幕」或按 Enter 跳过。后台时间不计进表现停留，减少动态效果模式用静态结果／数值与同一略过入口。
3. 快进或到点调用 **`ackFeedback(outcome.key)`**；只有当前结果键匹配才清结果层并进入 `next`，不写档、不改四维、不再掷点、不发第二次收益。新牌、补给、复活和号外在此刻才可交互；如需常驻上一幕短句，独立读 `run.lastOutcome`，不能再塞进当牌喊话／劫持 banner。多个动画帧或迟到的松手不能提交后继牌。
4. 结果阻塞是控制器内存态，不入档。中途关进程再继续，以已落盘后的节点为准，只在卡桌或对应弹层显示静态上一幕结果；不重播效果、不要求补点旧牌。第 1 幕→补给、第 30 幕→结局、风险→复活三条路径都要验证。终局声望落盘失败仍可读结局，但不得播放「已领」或开双倍广告。

### 6.3 Canvas 立绘与输入

| `Expression` | 五官与动作 | 默认触发（卡配的表达式优先，除非已退场） |
| --- | --- | --- |
| `neutral` | 平眼与短嘴，衣帽／道具仍有角色差异 | 没配置差分的静止表情 |
| `blank` | 双点眼、半张嘴、头后留白 | 首卡等剧烈误会的 `expression.idle` |
| `panic` | 瞳孔缩小、重眼白、后仰，配退场线框 | 已退场；拖向已知触边或武装的 100% 暗坑 |
| `sweat` | 斜眉、闭口、单汗滴，不靠颜色提示 | 拖向已武装概率风险 |
| `smirk` | 不对称眉嘴、侧眼、下巴抬起 | 成功使用本卡奇物介入；号外通关头像 |
| `shout` | 开口、抬眉、外层三环声纹 | 展开选中的喇叭模式与喊话成功；收起回原表情 |

渲染优先级：**结果层退场 > `SwipeChoice.resultExpression` > 结果动作默认 > 当前卡已知危险 > `card.expression[left/right/megaphone]` > 情境默认 > `idle`**。拖动不重新解析正文；在越预览阈值／换模式时切表情。`art.ts` 拆角色静态轮廓、衣帽道具、可替换五官、状态符号层；`ReignsArtRegistry.getPortraitCanvas(key, expression)` 按需缓存，200×200 源图、至多 24 项，离开场景释放；号外共用同一套绘制函数画到静态图，不另造角色体系。手画 10 个 `vector:` 道具图标，复用已有位图和 `fx`，**不调用付费生图或下载外部美术**。不靠全屏闪白、强震或提高真音量表现喊话；减少动态效果时保留方向、盖章文字、净值与危险轮廓。

HUD 四维常驻且按 `SWIPE_STAT_LABELS`，低／高危险用方向和文案，计算器旁显示准确净 Δ，手电提示按标签揭开概率。Canvas 仍按 750 逻辑宽，测试 320/360/390 CSS px 宽、短屏和刘海：关键按钮命中 `≥44 CSS px`，风险内容能滚读、无上下裁断；输入焦点可按 Tab／Enter、Escape 仅取消可取消层，触摸取消或未过阈回弹不结算。结果层、补给、工坊、广告中、重开确认互斥；恢复可选状态后焦点落到当前层首个有效操作。微信小窗和广告切前后台不能重触完成。

## 7. 持久化和迁移：图鉴保权益，活动局不跨玩法续跑

```ts
export type CodexReadResult = {
  codex: ReignsCodexSnapshot; warning: string | null;
  endingRecorded: boolean; bonusClaimed: boolean; // 针对参数 runId；无参数两项均 false
};
export interface RouteAStoreMethods { // 改入 SwipeStorePort，未列项保留
  readRun(): RunReadResult;
  readCodex(runId?: string): CodexReadResult;
  recordEnding(ending: SwipeEndingSummary, runId: string): {
    codex: ReignsCodexSnapshot; isNewDeath: boolean; newTitleIds: string[]; warning: string | null;
  };
  buyTalent(id: TalentId): { codex: ReignsCodexSnapshot; purchased: boolean; warning: string | null };
}
```

- **槽与版本。** 沿用 `reigns-ming.current-run.{a,b}.v1` 物理键以便跨版本识别；新信封 `format:2`，`run.version:2`，保留 `generation/contentVersion/run/checksum`，v2 校验和为 `sha256Json({format,generation,contentVersion,run})`，v1 仍按原 `sha256Json(run)` 读。`SwipeStore(storage, content: ReignsContentBundle, readOnly = false)` 从内容取得版本、默认解锁和引用集合；一起迁移 `src/main.ts`、`src/wechat.ts` 及测试构造。先读两槽，选 generation 最大的非损坏槽；同代时不兼容优先，仍同代同状态选 B。已损坏才向旧槽回退，完好但版本不符／未来格式不跨档回退。写非头槽后回读验证，不在失败路径清空前一头槽；不可读状态禁止覆盖。
- **v1 → v2 运行档。** 完好但在途的 v1 局返回 `incompatible`，不补字段、不重掷旧牌；首页写明「旧局不兼容。图鉴与声望保留；确认后才替换本机当前局。」作废旧档的确认只出现在主动开新局/接受挑战之后。完好的 v1 `ended` 额外返回 `legacyEnding` 供 `openLegacyEnding()` 只读看旧结局，无可操作牌、v3 同局邀请或双倍广告。若旧结算已存档但基础声望还没入图鉴，用原 `runId`／旧结束指纹补记**原额**一次；有收据即不重记。坏档不因迁移当空档；未知版本不解析，不从旧副槽「复活」到较早版本。
- **图鉴 v1 → v2。** 继续用 `reigns-ming.codex.v1` 和 `reigns-ming.codex.backup.v1` 两键，以 payload `version:2` 区分。读时先用原备份的预期字节校验恢复，再转换：保留四个统计值与声望余额、已解锁奇物／死因／羁绊／称号；旧版缺数组时补空；合并新版 10 个默认奇物、按 ID 去重，不重扣／回退已购解锁、不退款；新增 `unlockedTalentIds:[]`。保留内部 `lastRecordedRunId`、`lastEndingHash`、`recordedEndings`、`claimedBonusRunIds`，不在迁移时重算历史指纹或重发奖励。只读获取映射视图，首次合法写走备份＋回读事务提交 v2；写失败保持原账。非空但无法验证的账本不得拿空白图鉴覆盖。
- **v2 校验。** 校验三条 PRNG 的算法／状态／计数、整数四维、电量／充电、余量／库存键、身份与固化权益、重复候选／注入／旗、历史计数与当前牌、`lastOutcome` 的牌实例与合法结算幕。运行节点只能为当前牌、补给、复活或已结束之一；仅复活和结局的四维允许停在 0/100。内容版本变化后不按当前内容猜译带特定 `arc`、`rules`、`riskPrng` 的旧局。除只读旧结局外不保留旧字段镜像（`megaphoneActiveThisCard/draftOffers/draftRerolledThisOffer/lastOutcomeToast/lastOutcomeDelta/doubleReputationClaimed` 删除）。
- **声望只有图鉴一本账。** `recordEnding(ending, runId)` 显式比对已保存的当前终局（或可补记的 v1 结局）；v2 基础收据按 `runId`，v1 无 runId 的历史记账用原 hash 去重，不能按 seed 去重。`readCodex(runId)` 从收据给 `endingRecorded/bonusClaimed`；双倍只对当前已记账的 v2 结局发 `ending.reputationEarned` 一次，保留现有最近 64 次双倍收据策略。重新续档、换号外场景不再写另一份奖励标记。买改装时从 manifest 取真实价格与前置，在图鉴事务内再次验证余额、未拥有和只读；`RunRules` 只在下次开局固化。
- **读写失败。** 普通滑卡或领物未确认不重播动作，重新读取已确认节点；已完整播放视频的回报若未确认，在同进程保留原请求、预期写入的快照/收据，重读先判是否已写成功，未写且原节点相同才重试**同一笔**写入，不重看、不再掷点。如不可确认，锁在存档提示，不把未知当成功。当前是本地 SDK 回调，无跨进程回调凭证；被系统杀进程且未落盘的奖励不能自动恢复，UI 不承诺补发或云端同步。

## 8. 微信闭环：一张号外、常驻转发、四种自愿加速

### 8.1 《大明奇葩号外》与挑战链接

```ts
export interface ReignsBulletinModel {
  masthead: '大明奇葩号外';
  avatar: { key: PortraitKey; expression: Expression }; // 玩家身份，非最后交谈的 NPC
  stamp: { id: string; text: string; kind: 'exit' | 'victory' };
  epitaph: string; identityTitle: string; finalYear: number; turnsSurvived: number;
  finalStats: Readonly<SwipeStats>; relicNames: readonly string[];
  challengeLine: '敢用同一身份，撑过第30幕吗？';
}
export interface ReignsSharePayload { key: InteractionKey; invite: ReignsChallengeInvite; board: ReignsBulletinModel }
export type ReignsShareMenuContext = { kind: 'home' }
  | { kind: 'run'; invite: ReignsChallengeInvite }
  | { kind: 'ending'; payload: ReignsSharePayload };
// ReignsSocialPort.setCurrentShare(context: ReignsShareMenuContext): void
// ReignsSocialPort.shareReport(payload: ReignsSharePayload): Promise<ReignsShareResult>
// share.ts: drawReignsReportCard(platform: GamePlatform, board: ReignsBulletinModel): HTMLCanvasElement
// social.ts: encodeReignsChallengeQuery(invite: ReignsChallengeInvite): string
// social.ts: parseReignsChallengeQuery(query: Record<string, unknown>): ReignsChallengeInvite | null
```

- **绘制。** Phase 2 从终局摘要映射唯一 `board`：`identity.avatarKey`＋通关 `smirk`／退场 `panic`，印章取结局 ID/名，墓志铭取结局原句，奇物用 `shortName`，不再用未确认局内中间值。Phase 3 结束页与导出同读该模型。750×600 海报，四边≥36px：页眉报刊名与年份；左栏约 200px 头像、右栏大红章不超过两行，下方独立整句墓志铭与身份/「撑到第 X 幕」；底栏共享四维、用短名注明奇物、末行大字挑战。标题与红章 34–54px、墓志铭≥26px（最多三行），短名行可以换行，不把可读的主信息裁掉或缩成小字。对全部 39 个结局、最长身份名、0～4 件奇物实际绘制，验收截图含最短／最长／通关三张。通关和退场有可辨字样，不只靠红色深浅区分。
- **转发。** `social.ts` 初始化支持时注册一次 `wx.onShareAppMessage` 并 `showShareMenu({menus:['shareAppMessage']})`；删除首页、局内、退结算时的 `hideShareMenu`。默认首页用通用标题，无挑战参数；活动局含当前 seed/身份邀请、标明「同身份开新局」，不泄露未见的最终结果；终局用当前号外。同步菜单回调只读最近一次已确认上下文，终局图按 `key` 预生成一次，换局立刻失效；导出失败时菜单仍可发当前标题＋邀请，绝不拿旧战报冒充。主动「晒号外」复用 PNG（微信临时路径、Web 文件分享）；缺图的微信主动入口报不可导出，Web 能力不足延用文字链接/复制。`opened` 只表示调起，不宣称好友已收到；没有「分享后领声望」条件。
- **链接契约。** `sv=3&scene=reigns&cv=<contentVersion>&seed=<uint32>&identityId=<id>`，URL 编码一次。明确要求十进制非负 `0..4294967295`（无前导零、非指数、非小数）、`cv` 匹配 `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/`、身份 ID 匹配 `/^[A-Z][A-Z0-9_]{0,63}$/`；解析阶段不信任来源，控制器再查内容版本一致、身份存在。非 v3 不当挑战（旧 v2 仍开普通首页）；过期版本或未知身份只提示不能同案，不更改当前档。按完整邀请键去重冷启动／回前台，主动从聊天点同一张可再次邀请；确认和取消都有明确入口，局中正在存档或播广告时仅排队提示，不抢覆盖确认。
- **挑战公平口径。** 同版同 seed、同身份、同 10 默认奇物池、不带改装、不导入发送者战绩或装备；访客可用邀请的已知身份，不写永久解锁。按同样的选择序列可复现牌和补给，允许不同选择得到不同经历；挑战关闭会改变本局的复活、补给视频和充电视频，终局双倍声望可看（不改同局成绩）。

### 8.2 四处激励视频

| `placement`／入口 | 展示与可发条件 | 正常看完后的唯一提交 | 不看、取消或无库存 |
| --- | --- | --- | --- |
| `revive`／绝境复活 | 结果已驻留结束，`pendingRevive`、`!revivedOnce`；致死结算时平台可提供且为普通局才进入待救档，续档时允许当下无库存。 | 同一 `r:<turn>` 只救一次，按 §2.3 只处理触边、补 1 电、跳过致死牌进入下一状态；第 30 幕入通关。 | 「认领退场号外」始终可用，保存结束；主动取消视频不自动替玩家选退出。无库存时明确说明。 |
| `draft_offer`／换一批、全都要 | 补给 `picksMade===0`、`!rewardUsed`；刷新需 `!rerolled` 且有不同候选；全都要需完整 3 件且空槽≥3。免费刷新仍是独立按钮，不能误入视频。 | `option:'reroll'` 换 3 个报价、不取物，标 `rerolled/rewardUsed`；`'take_all'` 按报价顺序一笔全取、触发入包和羁绊，关闭本轮。每轮最多一次成功视频；免费刷新后可全拿，但不可再视频刷新。 | 原报价、次数、进度都不变，仍可正常选；槽位不够时不显示「全都要」假按钮。 |
| `megaphone_recharge`／紧急换电 | 打开当前卡的喇叭面板，电量为 0、`!emergencyRechargeUsed`。 | 同一 `c:<实例>` 加 1 电、标记每局一次；保留未满的正常充电进度，不替玩家选模式、不推进剧情／PRNG。 | 回三模式可读状态或关闭继续 L/R；没实际加电不画充满动效。 |
| `double_reputation`／这期号外翻倍 | 终局层确认基础声望已入图鉴、有正金额、当前 `runId` 无双倍收据。 | 以 `runId` 一笔加相同金额并写图鉴收据；号外更新领取文案，不重算分数、不再写运行槽。 | 基础声望已具备；自由分享、回主页或再来一局。 |

**公共屏障：** `rewardOffers` 只派生当前层匹配的请求，未加载／缺广告位／Web 返回 `no_inventory` 与原因，已领回报显示 `claimed`，结构上不可用就不提按钮。`watchReward` 开始前重查保存/只读状态、请求键、选项、库存并设 `busy`；单 SDK 槽，不并发。只有 SDK `onClose({isEnded:true})` 才是 `completed`；空参数、取消、`load/show/onError` 失败不发。回调先验证 epoch、当前 run/overlay/目标键、资源前置，再执行一次事务；页面切后台返回不重放，销毁、重复回调、过时键均无效。广告不可挡正常读牌、选取或结束。埋点分 `reigns_reward_offer`（`reportSurfaceShown` 确认实际可见；每 key/option 一次）、`reigns_reward_start`、`reigns_reward_result`、`reigns_reward_granted`（已落盘）；沿用 `placement/status/amount` 字段，白名单加入 `option` 与 §6.1 的 `within_15s`。状态统一 `ready/no_inventory/completed/cancelled/unavailable/granted/save_failed`，避免拿播放成功代替发放成功。

**正式环境风险：** 本地游客构建验证无广告路径；`WECHAT_APPID` 与 `WECHAT_REWARDED_AD_UNIT_ID` 按现有构建注入。只有具备正式小游戏配置、有库存并经授权的真机能验收真实看完、提前关闭、无库存和菜单转发。没有条件时明确标记未验，不能用测试 SDK 回调冒充上架证据。平台审核、广告填充和收入不由设计承诺。

## 9. 数值校准和发布门槛（Phase 2 调参，Phase 4 验证）

### 9.1 固定实验口径

- `baseline`：10 默认奇物、无改装、无任何视频、不使用手动烧牌／锁值、补给从报价等概率拿一件；自动护持、介入、金牌、短剧和所有自然充电走真实引擎。这是胜率门槛的账号口径；另用 `progression` 看满解锁/满改装和主动技能的上限，用 `combo_hunter` 定向覆盖羁绊。不要用去掉短剧或强行为策略保命的「简化仿真」当结果。
- `random`：当前能喊则等概率选 L/R/喊话类，喊话类内三模式再等概率（不能给三种 M 各一票，从而无意把喊率改成 3/5）；空电 L/R 等概率。策略 RNG 和选补给 RNG 与游戏三流独立，各用 `(seed ^ 0x27d4eb2f)>>>0`、`(seed ^ 0x165667b1)>>>0` 初始化。同 seed 跨策略共用身份与发牌初值，按照分支各自演化。
- `balanced`：枚举有效 L/R/M，纯 `projectChoice` 取当前牌的成功净值；预测会触边或 100% 退场的分支记 `+∞`。其余评分 `Σ(after-50)² + 600×危险维数 + 12000×scriptedDeathPct/100 + 电量保留代价`，危险为 1–12/88–99，M 且电量未满时保留代价 225，其他 0；越小越好。平分按 L、R、`MEGAPHONE_MODES` 顺序；全不可保则同序走，不能回溯试下张。此策略可见真实净值/概率，是固定的当牌数值基准，不宣称玩家有同等信息。
- `progression`：全 18 件可抽、全 6 改装、无视频；仍按 `balanced` 打分，若所有选择会触边／必退场，先尝试一次能使当牌有可行解的 502（四维固定顺序），否则合法时用打火机换牌；补给按当前 `picksLeft` 完整取完，可用免费刷新时在选项全部为已持有奇物的非羁绊搭档才刷新。只分开报告策略行为，不能把这个结果混进基线。`combo_hunter` 用同样基线打分但按种子轮换目标羁绊，优先取缺件/执行需要的首嗓子；定向端到端种子同时测 9 羁绊与其金牌。
- 调参集 `0..9999`，最终留出集 `10000..29999`，每策略每 seed 一局；报告内容版本、种子区间、策略版本、样本量、百分点和 Wilson 95% 区间。最终验收只看留出集。未达标回调参集改数，不按失败 seed 定向改卡；下一次验收使用预先登记、互不重叠的后续 20,000 区间，保留失败报告。策略、公式或分母变更视同新实验，不静默与任务中 92% 比较。

### 9.2 硬验收与调参顺序

| 量 | 分母及门槛 |
| --- | --- |
| 基线胜率 | 成功通关／全部运行；`balanced` **20%–40%**，`random` **1%–5%**（含端点）。异常、卡死不剔样掩盖，异常必须为 0。满改装单报；`balanced` 成品胜率 >60% 要回查强构筑与充电经济。 |
| 8 个边界 | 两策略分别统计：边界主死因须占全部失败≥60%；八个边界各占本策略边界失败 **3%–25%**，`D_NETWORK_MAX` 单独封顶 **20%**。按八种主死因判门槛，另外报告所有同时触边、卡式退场和一次性护持，不能折进其它边分母。 |
| 普通牌形状 | 基线实际**普通发牌**数（排除引导/Boss/金牌/续拍），有概率风险或开启延迟退场承诺归「贪心／伏笔」；否则若某维 L/R 同号且各 `|Δ|≥8` 为「同压」，其余归对冲、须至少一维反号；目标 §2.2 的 55/25/20 各±8pp。普通牌出现率按策略×幕×地区分桶；每桶≥400 张普通牌，任一卡占≥8% 时纳入 §4.2 的三模式显式内容检查。样本不足用独立覆盖集补桶，不改胜率分母。 |
| 到达与经济 | 分布报生存 p10/p50/p90、按地区及身份的胜率/边界，喊话模式/幕位置/未花电和余量使用、首购及通关声望、满开预计局数。9 羁绊／14 金牌、6 短剧全部拍、30 卡式退场、8 边界、旧劫持及称号均须有合法初始局可重演序列；留出集中稀有路径可用定向 seed 和操作补覆盖，不把定向结果混进胜率。 |

**归因：** `projectChoice(…, true)` 在选中后才搜集调试 trace，按实际结算顺序记录底牌或覆盖来源、奇物倍率、羁绊倍率、加值、锁、舍入、夹值和护持；倍率按奇物后羁绊的累计系数记增量，范围与生产结算一致。成功 `steps` 之和等于净值，`rawEdges` 录夹值前所有越界候选；风险命中用 `ChoiceOutcome.delta` 归入 `cardRisk`、不计成功 trace。Boss 是牌来源分组，**不**重复当独立加成。每维再记 `(前值,净Δ,后值)` 和首次进入危险档的来源分桶。先查实际同向压力/排序/冷却偏差，再调每幕条件和权重、裸 Δ→Boss 主压力→电量和构筑倍率；不为达标改死因优先级、给指定身份免死、删有效风险路径或在策略中硬编码救命牌。

**局外经济报告：** 报首笔可消费 35 点的局数分位、普通失败／通关声望分位、无视频与「仅终局全看」下消耗 1510 声望的累积局数分位（按固定种子顺序累计真实已结算声望；预算对比不是广告填充预测）。避免拿 `1510/最高 72` 当典型用户总时长。多账号阶段分别检查默认 10 件、新解锁进入下局、全解锁首选分布。

## 10. 文件归属、推进次序与验收

| 阶段／唯一写入归属 | 实施顺序 | 交接条件 |
| --- | --- | --- |
| **Phase 2：引擎、内容、平台协议。** `src/reigns/{types,engine,controller,store,validator,loader,social}.ts`、`src/{main,wechat}.ts`、`tools/validate-reigns.mjs`、`assets/resources/data/reigns_ming/` 八文件。 | 先钉 §3、§7、§8 接口和 30 幕状态图；再实现纯引擎/数据校验、快照和图鉴迁移、控制器效果和广告事务；同步端入口与八文件内容。挑战编解码移到 `social.ts`，去掉 `share.ts` 的旧编解码导出；由 Phase 4 迁测试调用。依 §9 调内容，不改 UI 文件，不动 `ming_end/` 或旧 ID。 | Reigns 内容校验可跑，Node 直跑第 1 幕→补给、6 条链、30 幕终局和存取循环；有 v1 fixture 可复核。交付接口、内容校验计数、稳定种子、可重演操作，不交「假广告已发」或两版 API 并存。 |
| **Phase 3：Antigravity，Canvas 与手感。** `src/reigns/{view,renderer,art,share}.ts`；`src/ui.ts` 仅在缺少原语时最小扩展，避免改变旧玩法。 | 按 §6 接线：开局、结果驻留、输入去重→四维/模式/奇物动作→工坊和四广告点→漫画、号外、分享导出。`share.ts` 只负责排版出图并删掉移至 `social.ts` 的编解码函数。不能写游戏状态／推测奖励、在渲染帧重算随机，或在 UI 复制费用及四维名。变更接口先回由 Phase 2 的单一所有者。 | 实际发行面录第 1 幕三路径、补给两次领取、快速连按、护持/锁值/烧牌、Boss 结果、断点续档、全屏/短屏、号外与失败提示。PNG 有证据，动态/减少动态两模式和鼠标/触屏/键盘能到同一状态；记录 §6 时间和三张实图；无付费素材调用。 |
| **Phase 4：OMP，回归、仿真与集成验收。** `tools/simulate-reigns.ts`、`tests/reigns-{engine,integration,social,store-wechat,validator}.test.mjs` 及所需测试 fixture；不暗改引擎或生产数值。 | 以 §§2–9 写可达路径和边界用例，替换绑定旧必死方向或旧提示词的断言，不删行为覆盖。仿真 CLI 增 `--suite=tune|holdout|progression`、`--seed-start=<uint32>`、`--seeds=<n>`（覆盖默认区间时必须显式记录），输出 §9 JSON。失败给 Phase 2/3 提供 seed＋动作序列或设备/屏幕证据，由对应所有者修。 | §9 留出分布、全部测试、内容双校验、Web/微信包构建；游客路径和有正式库存的真机路径分别报告，保留未验项，不等价替换。 |

**依赖：** Phase 2 先发布契约，Phase 3 据此迁完全部调用，Phase 4 可并行准备 fixture 与仿真，但整树类型检查和发布构建只在 2/3 合并后做。接口切换期以 Node 验证引擎和内容，不为让旧 UI 单独通过编译保留过期别名。仿真未达标反馈 Phase 2 调数再交，不由 UI 做隐性补偿。最终内容打包前确认所有旧 ID 仍在、manifest 版本和挑战链接版本配套。

**Phase 4 行为矩阵：**

- 引擎：同 seed 同输入的三流及结局一致；预览、无效键、沾手拖拽不抽随机；三模式扣费仅一次、自然电及间隔不溢出；负/正四维、双边同触优先级、概率前置不骰/1..99/100、保命消耗和卡式退场优先；末幕复活终止。6 条链每种 L/R/M 与有效劫持接下一拍，考过 Boss 插播、队列空间不足、冷却和注入条件。胶/玉米有旗与无旗都能举证。
- 构筑：10 初始抽池、刷新候选有效更换、锁定件不会提前抽到、锁/烧/护持跨保存、全拿和额外槽不超额、固化规则不受局中购买影响、9 羁绊刚好生效一次。验证同种子不同 runId 结局分别入账、声望买入不可跨只读/透支。
- 存档：旧 v1 未结束/已结束/老收据/旧图鉴缺数组；v2 结果未退层时杀进程、重放同键、旧副槽回退、未知未来格式、内容版不匹配；上一次写后读备份失败、图鉴先后写失败、第二个 Web 标签只读，未知账不覆写。结算基础分与双倍跨回读恰好一次。
- 社交与 IAA：三个屏幕调用同一右上角菜单、PNG 导出失败不污染当前邀约、v3 真链接打开和旧/坏链接不覆盖。四处分别测看完、提前关、空参数、无库存、show 失败、重复/过时回调、写入失败、前后台切换及取消，SDK 测试用事件替身；游客视图明确无库存，无「已发」假消息。正式设备实看视频与发到测试会话另附证据。

**合并门禁（Phase 4 执行，不是本计划已运行结果）：**

```sh
npm run validate:reigns
npm run validate:content -- --content assets/resources/data/ming_end
npm test
npm run typecheck
npm run simulate:reigns -- --suite=holdout
npm run simulate:reigns -- --suite=progression
npm run build
npm run build:wechat
```

`validate:reigns` 硬检：110 牌、8 Boss 原档期、14 金牌、6 条完整无环短剧（15 个 `injectionOnly` 续拍）、39 结局（38 退场）、18 奇物/10 默认、9 羁绊、6 改装和 5 身份；三模式对固定名单、入队链和 13 标签模板覆盖；风险类型、条件、ID、点数、价目／前置、仅一侧可配置卡式退场。印章、墓志铭、结果短句去首尾空白后非空，最多 16／48／52 个 Unicode 码点；画幅和字形溢出另由 Phase 3 实绘验证。仿真补充动态高频覆盖和可达性，人工逐卡审笑点与微信红线。微信构建保现有 ES2020 和 4MiB 单包／30MiB 总包限制；没有真机库存、批准的测试 AppID 或审核回执时，不写「正式可投放」。

**风险归属：** Phase 2/4 联合处理高压牌与救援频率对胜率的影响，留出分布不达即返调；Phase 3 负责终局长文、短屏按键和冷启动时间，不靠减字号或缩掉反馈层达标；运营负责微信渠道配置、真机转发和审核。v1 在途局不迁移是有意的断代，必须预告并允许玩家不覆盖；权益余额和旧结局不随之清零。

