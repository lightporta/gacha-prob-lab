import type { Lang, MessageKey } from './messages';

export interface TheorySection {
  id: 'hazard' | 'chain' | 'renewal' | 'cr' | 'value';
  titleKey: MessageKey;
  paragraphs: string[];
  formulas?: string[];
  note?: MessageKey;
}

/**
 * Long-form bilingual theory copy for the in-app explainer.
 * Numbers in braces are filled by the component from the exact engine, so the
 * prose stays consistent with whatever configuration the user is exploring.
 */
export const theory: Record<Lang, TheorySection[]> = {
  en: [
    {
      id: 'hazard',
      titleKey: 'explainer.section.hazard',
      paragraphs: [
        'A wish is a Bernoulli trial whose success probability depends on the number of pulls since the last 5-star. HoYoverse publishes a 0.600% base 5-star rate and a guarantee of at least one 5-star per 90 wishes. The steep ramp in the seventies ("soft pity") is not published as a curve, but the published 1.600% consolidated rate is mathematically impossible without one.',
        'The waiting time for any 5-star therefore has a state-dependent hazard, not a geometric distribution. Its mode sits against the hard-pity wall, which is exactly why a player\'s experience is dominated by late pulls even though the "average" is 62.5.',
      ],
      formulas: [
        'h(n) = 0.006                         (1 ≤ n ≤ 73)',
        'h(n) = min(1, 0.006 + 0.06(n − 73))  (74 ≤ n ≤ 89)',
        'h(90) = 1',
        'f(n) = h(n) · ∏_{i=1}^{n−1} (1 − h(i))',
        'E[N_any] ≈ {meanAny} pulls',
      ],
    },
    {
      id: 'chain',
      titleKey: 'explainer.section.chain',
      paragraphs: [
        'The transient state is X = (k, g, r). k ∈ {0,…,89} is the pity counter; g ∈ {0,1} is the 50/50 flag (1 means the next featured 5-star is guaranteed); r ∈ {0,…,3} is the Capturing Radiance counter, present only in CR mode. Classic mode therefore has 90 × 2 = 180 states and CR mode has 720.',
        'A non-5-star pull moves (k,g,r) → (k+1,g,r) with probability 1 − h(k+1). A 5-star resets k = 0 and resolves the featured/non-featured kernel. A 50/50 loss sets g = 1, so the same cycle must spend a second 5-star; a featured outcome ends the cycle and the next one starts at g = 0.',
        'The exact solver does not sample this chain. It propagates the full distribution with two sparse matrices: P0 for transitions that do not produce a featured 5-star, and P1 for transitions that do. This is what makes the curves "exact" rather than Monte Carlo estimates.',
      ],
      formulas: [
        'P(X_{n+1} = (k+1,g,r) | X_n) = 1 − h(k+1)',
        '50/50:  P(WON) = 0.5,  P(CR) = 0.5·p_r,  P(LOST) = 0.5·(1−p_r)',
        'guarantee: P(featured) = 1 when g = 1',
      ],
    },
    {
      id: 'renewal',
      titleKey: 'explainer.section.renewal',
      paragraphs: [
        'A featured cycle starts immediately after the previous featured 5-star, so it always starts at g = 0. If the 50/50 is won (including a CR rescue), the cycle is one 5-star waiting time; otherwise the guarantee adds a second. With consolidated win probability w̄ = {winRate}, the cycle length is the mixture f_N1 = w̄ f + (1 − w̄)(f ∗ f).',
        'N_m — the pulls needed for m copies — is the m-fold sum of cycle lengths. In classic mode cycles are i.i.d., so an FFT convolution is exact and matches the sparse DP to below 1e-10. In CR mode consecutive cycles are dependent, so the exact answer comes from the sparse Markov counting DP over (k,g,r).',
        'With constant income C_eff Fates per patch, X(t) counts featured 5-stars in B(t) = ⌊C_eff · t⌋ pulls; its exact distribution is another counting DP. The renewal CLT is the dashed approximation: E[X(t)] ≈ C_eff t / μ and Var ≈ C_eff t σ² / μ³, where μ and σ² are the stationary N₁ moments. It is asymptotic, and it is weakest for small t or when cycles are strongly dependent.',
      ],
      formulas: [
        'f_N1(n) = w̄ f(n) + (1 − w̄)(f ∗ f)(n)',
        'N_m = N₁^(1) + … + N₁^(m)',
        'P(X(t) ≥ x) from the counting DP at n = ⌊C_eff·t⌋',
        'CLT: E[X(t)] ≈ C_eff·t/μ,  Var[X(t)] ≈ C_eff·t·σ²/μ³',
      ],
    },
    {
      id: 'cr',
      titleKey: 'explainer.section.cr',
      paragraphs: [
        'Capturing Radiance was added in Version 5.0. It applies only to Character Event Wishes and only when a 50/50 is in effect — never on a guaranteed pull. HoYoverse discloses a 0.018% base trigger probability and a consolidated 55.000% chance that a 5-star is the promotional character. The same Q&A states that if the promotional character was the second 5-star on three consecutive occasions, Capturing Radiance is guaranteed the next time a 5-star is obtained.',
        'Community reconstructions agree on a counter but disagree on how a win updates it. Both variants are available in this lab, and the top bar shows which one is active:',
        '• Counter model (win −1): a loss adds 1, a direct win subtracts 1 (clamped at 0), and r = 3 forces a rescue. With p = [0,0,0,1] the stationary distribution is π = (1/3, 1/3, 2/9, 1/9) and w̄ = 5/9 ≈ 55.56%. This is the default and is the model most Chinese-language community analyses use.',
        '• Streak-reset model (win → 0): a loss adds 1, a direct win resets the counter to 0, and three consecutive losses force a rescue on the next 50/50. With p_r = 0 the aggregate is 8/15 ≈ 53.33%; a constant p = {calibratedPct} on every 50/50 attempt raises it to exactly 55.000%. Click "Match official 55.000%" to switch to these probabilities.',
        'Neither rule set is official pseudocode. What matters for modelling is that the assumption is explicit: the consolidated rate, the stationary distribution, and every downstream distribution all follow from it, so the 55.56% vs 55.000% difference can be measured instead of hidden.',
      ],
      note: 'explainer.calibrationNote',
    },
    {
      id: 'value',
      titleKey: 'explainer.section.value',
      paragraphs: [
        'Let V(k,g,r) be the expected number of pulls until the next featured 5-star. First-step analysis gives V(s) = 1 + Σ_{s′ non-featured} P(s,s′) V(s′). In matrix form V = (I − Q)⁻¹ 1, where Q is the sub-stochastic kernel of non-featured transitions. The system closes in a single backward pass because a loss moves to g = 1, whose next 5-star is guaranteed featured; equivalently V = (I − Q)⁻¹1.',
        'V(0,0,r) is the expected cycle length starting from radiance counter r, and the curve over k shows how much pity progress is worth in remaining pulls. This is the state-space optimization view: instead of simulating, the exact cost-to-go of every state is available, and the marginal value of each pull can be compared directly.',
      ],
      formulas: [
        'V(s) = 1 + Σ_{s′ ∉ featured} P(s,s′)·V(s′)',
        'V = (I − Q)_{−1} · 1',
        'E[N₁ | start r] = V(0, 0, r)',
      ],
    },
  ],
  zh: [
    {
      id: 'hazard',
      titleKey: 'explainer.section.hazard',
      paragraphs: [
        '每一抽是一次伯努利试验，其成功概率取决于距离上一个五星已经抽了多少次。米哈游公示的五星基础概率为 0.600%，并保证每 90 抽至少出一个五星。七十多抽之后概率陡升的「软保底」没有以曲线形式公示，但公示的五星综合概率 1.600% 在数学上要求存在这样一条爬坡曲线。',
        '因此「任意五星」的等待时间不是几何分布，而是带状态依赖风险率的分布。它的众数贴在 90 抽硬保底上——这也解释了为什么平均 62.5 抽，玩家体感却常常是「吃满保底」。',
      ],
      formulas: [
        'h(n) = 0.006                         (1 ≤ n ≤ 73)',
        'h(n) = min(1, 0.006 + 0.06(n − 73))  (74 ≤ n ≤ 89)',
        'h(90) = 1',
        'f(n) = h(n) · ∏_{i=1}^{n−1} (1 − h(i))',
        'E[N_any] ≈ {meanAny} 抽',
      ],
    },
    {
      id: 'chain',
      titleKey: 'explainer.section.chain',
      paragraphs: [
        '瞬态状态为 X = (k, g, r)：k ∈ {0,…,89} 是保底计数；g ∈ {0,1} 是小保底标志（1 表示下一个五星必定为 UP）；r ∈ {0,…,3} 是捕获明光计数，仅在明光模式存在。因此经典模式有 90 × 2 = 180 个状态，明光模式有 720 个。',
        '没出五星的抽以 1 − h(k+1) 的概率把状态推进为 (k+1, g, r)。出五星时 k 归零，并按下面的核决定是否 UP、是否触发明光。小保底歪了会置 g = 1，同一周期必须再花一个五星；一旦拿到 UP，周期结束，下一周期从 g = 0 开始。',
        '精确求解器不做蒙特卡洛。它用两个稀疏矩阵传播整个分布：P0 表示「没有产生 UP 五星」的转移，P1 表示「产生了 UP 五星」的转移。这正是曲线被称为「精确」而不是「模拟估计」的原因。',
      ],
      formulas: [
        'P(X_{n+1} = (k+1,g,r) | X_n) = 1 − h(k+1)',
        '50/50：P(命中) = 0.5，P(明光) = 0.5·p_r，P(歪) = 0.5·(1−p_r)',
        '大保底：g = 1 时 P(UP) = 1',
      ],
    },
    {
      id: 'renewal',
      titleKey: 'explainer.section.renewal',
      paragraphs: [
        '一个 UP 周期紧接在上一个 UP 五星之后开始，所以周期起点总有 g = 0。如果这次 50/50 命中（含明光救援），周期只包含一个五星的等待时间；否则大保底会再加一个五星。设综合不歪率为 w̄ = {winRate}，周期长度的分布就是混合 f_N1 = w̄ f + (1 − w̄)(f ∗ f)。',
        'N_m（拿 m 个 UP 所需抽数）是 m 个周期长度之和。经典模式下周期独立同分布，FFT 卷积给出精确解，并与稀疏 DP 吻合到 1e-10 以下。明光模式下相邻周期不独立，精确解来自 (k,g,r) 上的稀疏马尔可夫计数 DP。',
        '若每版本恒定获得 C_eff 抽，X(t) 就是 B(t) = ⌊C_eff · t⌋ 抽内获得的 UP 五星数量，其精确分布同样由计数 DP 得到。虚线是更新过程 CLT 近似：E[X(t)] ≈ C_eff t / μ，Var ≈ C_eff t σ² / μ³，其中 μ、σ² 是平稳 N₁ 的均值和方差。它只在渐近意义下成立，t 很小时或周期强相关时误差最大。',
      ],
      formulas: [
        'f_N1(n) = w̄ f(n) + (1 − w̄)(f ∗ f)(n)',
        'N_m = N₁^(1) + … + N₁^(m)',
        '在 n = ⌊C_eff·t⌋ 处由计数 DP 得 P(X(t) ≥ x)',
        'CLT：E[X(t)] ≈ C_eff·t/μ，Var[X(t)] ≈ C_eff·t·σ²/μ³',
      ],
    },
    {
      id: 'cr',
      titleKey: 'explainer.section.cr',
      paragraphs: [
        '捕获明光于 5.0 版本加入，只作用于角色活动祈愿，并且只在「小保底」时生效——大保底不会触发。米哈游公示：明光基础触发概率 0.018%；包含明光后，五星为当期 UP 角色的综合概率为 55.000%。公告还说明：若 UP 角色连续三次都是「第二个五星」，则下一次获得五星时必定触发捕获明光。',
        '社区反推的模型都会维护一个计数器，分歧在于「不歪」如何更新它。本实验同时提供两种变体，顶栏会显示当前采用哪一种：',
        '• 计数器模型（不歪 −1）：歪 +1，直接命中 −1（最低为 0），计数到 3 时强制明光。取 p = [0,0,0,1] 时平稳分布 π = (1/3, 1/3, 2/9, 1/9)，综合不歪率 w̄ = 5/9 ≈ 55.56%。这是默认模型，也是中文社区讨论中最常见的一种。',
        '• 连胜重置模型（不歪归零）：歪 +1，直接命中把计数清零，连续歪 3 次后下一次 50/50 必触发救援。p_r = 0 时综合不歪率为 8/15 ≈ 53.33%；若每次 50/50 的触发率恒为 p = {calibratedPct}，则恰好得到 55.000%。点击「对齐官方 55.000%」即可切换到这组概率。',
        '两套规则都不是官方伪代码。对建模而言最重要的是假设显式：综合不歪率、平稳分布和所有下游分布都由该假设推出，因此 55.56% 与 55.000% 的差异可以被度量，而不是被隐藏。',
      ],
      note: 'explainer.calibrationNote',
    },
    {
      id: 'value',
      titleKey: 'explainer.section.value',
      paragraphs: [
        '令 V(k,g,r) 表示从该状态出发到下一个 UP 五星的期望抽数。首步分析给出 V(s) = 1 + Σ_{s′ 非 UP} P(s,s′) V(s′)。写成矩阵形式即 V = (I − Q)⁻¹ 1，其中 Q 是所有「未产生 UP」转移构成的次随机核。由于歪掉后进入 g = 1，而 g = 1 的下一个五星必定是 UP，这个系统可以一次反向递推闭合；等价写法仍是 V = (I − Q)⁻¹1。',
        'V(0,0,r) 就是从明光计数 r 出发的期望周期长度；固定 r 后沿 k 的曲线则显示「保底进度」值多少抽。这就是状态空间优化的视角：不靠模拟，每个状态的精确剩余代价都可得，单抽的边际价值可以直接比较。',
      ],
      formulas: [
        'V(s) = 1 + Σ_{s′ ∉ UP} P(s,s′)·V(s′)',
        'V = (I − Q)⁻¹ · 1',
        'E[N₁ | 起点 r] = V(0, 0, r)',
      ],
    },
  ],
};
