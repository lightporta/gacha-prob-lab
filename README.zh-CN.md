# 抽卡概率建模引擎与动态分布可视化

[![CI](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/lightporta/gacha-prob-lab/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-blue)
![React 19 + TypeScript + Canvas](https://img.shields.io/badge/frontend-React%2019%20%2B%20TypeScript%20%2B%20Canvas-06b6d4)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

这是一个经过数学验证的**离散时间马尔可夫链（DTMC）+ 更新过程**建模工具，配套 60fps HTML5 Canvas 交互式面板，用于模拟「每版本恒定获得原石」条件下《原神》角色活动祈愿的抽取过程。

**1.1 版本新增：**完整的中英双语界面（包括 Canvas 内文字与理论面板）、内置「模型与理论」解释页（实时精确数值 + 文献来源）、两套明确标注的捕获明光状态模型与一键对齐官方 55.000% 的校准、精确的状态价值函数，以及若干状态空间与性能优化。

English documentation: [README.md](README.md)。

## 项目结构

```text
gacha-prob-lab/
├── .github/workflows/ci.yml   # GitHub Actions CI（pytest + Vite 构建）
├── backend/
│   ├── config.py              # 预设、风险率参数、明光变体、官方公示数值
│   ├── mechanics.py           # 风险率 h(n)、转移核、单抽引擎
│   ├── exact_solver.py        # FFT 卷积与稀疏马尔可夫 DP 的精确 PMF/CDF
│   ├── simulator.py           # 有状态步进器与向量化蒙特卡洛引擎
│   ├── api.py                 # FastAPI：精确数据、模拟批次、导出
│   ├── cli.py                 # 无头批量模拟与 CSV/JSON 导出
│   └── tests/
│       └── test_verification.py
├── frontend/                  # React + Vite + TypeScript + Tailwind CSS + Canvas
│   └── src/
│       ├── i18n/              # 类型安全的中英词典、Provider、理论文案
│       ├── components/        # 控制栏、动画、解释面板、检查器
│       ├── sim/               # 浏览器端精确/回退引擎与会话状态
│       └── hooks/             # 模拟循环
├── LICENSE
├── Makefile
├── pyproject.toml
└── README.md
```

## 安装与运行

### 快速开始（Makefile）
```bash
make install       # 创建 .venv，安装 Python 与 npm 依赖
make test          # 运行后端验证测试（pytest）
make dev-backend   # 在 http://127.0.0.1:8000 启动 FastAPI
make dev-frontend  # 在 http://localhost:5173 启动 Vite
make build         # 类型检查并构建前端
make export        # 将 JSON/CSV 数据集导出到 ./exports
```

### 1. 后端（Python 3.11+）
```bash
python3.11 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
.venv/bin/python -m pytest backend/tests -q
```

启动 FastAPI：
```bash
.venv/bin/uvicorn backend.api:app --reload --port 8000
```

### 2. 前端（React + Vite + Canvas）
```bash
cd frontend
npm install
npm run dev
```
打开 `http://localhost:5173`。Vite 会把 `/api/*` 代理到 `http://127.0.0.1:8000`。视图 1、2 也带有浏览器端回退引擎，因此即使后端离线，实时抽卡动画与 `N_1` 精确曲线仍可工作。

## 中英双语界面（ZH / EN）

顶栏的 **ZH | EN** 切换会实时更新整个实验：

- 所有控件、标题、图例、事件记录与检查器；
- HTML5 Canvas 内绘制的全部文字；
- 「模型与理论」解释面板；
- `document.documentElement.lang` 与网页标题。

语言选择保存在 `localStorage`（键名 `gacha-prob-lab.lang`）。首次访问按浏览器语言判断（`zh-*` 使用中文，否则英文）。词典集中放在 [`frontend/src/i18n/messages.ts`](frontend/src/i18n/messages.ts)，中文缺键会直接导致 TypeScript 编译失败，而不会在界面上露出原始键名。

## 概率模型摘要

### 风险率函数 `h(n)`
对第 `n = k + 1` 抽（`1 <= n <= 90`）：
- `1 <= n <= 73` 时 `h(n) = 0.006`；
- `74 <= n <= 89` 时 `h(n) = min(1.0, 0.006 + 0.06 * (n - 73))`；
- `h(90) = 1.0`。

任意五星的精确等待时间分布为 `f(n) = h(n) * prod_{i=1}^{n-1} (1 - h(i))`，`E[N_any] ≈ 62.30`。需要强调：**软保底曲线本身是社区估计**。米哈游公示了 0.600% 基础概率、90 抽保底与 1.600% 五星综合概率，但从未公布逐抽曲线；而 1.600% 的综合概率在「恒定 0.600%」模型下不可能成立，所以爬坡一定存在，只是具体形状未知。

### 状态空间
瞬态状态为 `(k, g, r)`：
- `k ∈ {0..89}`：距上一个五星已抽次数；
- `g ∈ {0,1}`：小保底标志（`1` 表示下一个 UP 五星必得）；
- `r ∈ {0..3}`：捕获明光计数（仅明光模式）。

因此经典模式有 180 个状态，明光模式有 720 个。两个稀疏矩阵 `P0`（未产生 UP 五星）与 `P1`（产生 UP 五星）负责传播精确分布。

### 捕获明光：两套显式模型
米哈游「捕获明光」问答（2025 年 2 月 10 日更新）公示：

- 捕获明光的**每抽**基础触发概率为 **0.018%**；
- 包含明光后，角色活动祈愿的五星为当期 UP 角色的综合概率为 **55.000%**；
- 若 UP 角色连续三次都是「第二个五星」，则下一次获得五星时必定触发捕获明光；
- 明光只作用于角色活动祈愿，且只在「小保底」时生效，大保底不会触发。

公告没有说明「小保底不歪」时计数器如何更新，因此本项目同时暴露两套社区反推模型，而不是偷偷选择其一：

| `cr_variant` | 不歪时计数 | 默认触发向量 | 综合不歪率 | 平稳分布 `π` |
|---|---|---|---|---|
| `counter_decrement` | `r → max(r − 1, 0)` | `[0, 0, 0, 1]` | `5/9 ≈ 55.56%` | `(1/3, 1/3, 2/9, 1/9)` |
| `streak_reset` | `r → 0` | `[p, p, p, 1]`，`p = 4.2122%` | `55.000%` | `(0.5500, 0.2634, 0.1262, 0.0604)` |

两种变体在 `r = 3` 时都强制救援。点击**「对齐官方 55.000%」**会切换到 `streak_reset` 并使用校准后的 `p = 0.042122…`。注意：计数器变体在触发概率非负的前提下**无法**精确达到 55.000%——它的零触发下限已经是 `5/9 ≈ 55.56%`。这个差异被显式呈现，而不是被隐藏。

为什么是 `p = 4.2122%`？在连胜重置链中，零触发对应 `8/15 ≈ 53.33%`；对四状态平稳分布求解，使综合不歪率恰好等于 `0.55000`，得到 `p = 0.042122003…`（等价地，每次 50/50 的 UP 概率为 `0.521061…`）。这与社区独立校准官方综合概率的结果一致。它并不等同于「每抽 0.018%」：保底会把五星长期率抬到 1.600%，所以两个公示值对应不同的条件概率。

### UP 周期 `N_1`、`N_m` 与 `X(t)`
- **`N_1`**：周期从 `g = 0` 开始。综合不歪率为 `w̄` 时，周期以 `w̄` 的概率只含一个五星等待时间，否则含两个：`f_N1 = w̄ f + (1 − w̄)(f * f)`。
- **`N_m`**：m 个周期长度之和。经典模式用精确 FFT 卷积（与稀疏 DP 吻合到 `< 1e-10`）；明光模式下相邻周期是马尔可夫更新过程，因此用 `(k, g, r)` 上的稀疏计数 DP。
- **`X(t)`**：`B(t) = floor(C_eff * t + 1e-9)` 抽内获得的 UP 五星数，由同一计数 DP 精确给出。
- **更新过程 CLT**：`E[X(t)] ≈ C_eff t / μ`、`Var[X(t)] ≈ C_eff t σ² / μ³`，其中 `μ = E[N_1]`、`σ² = Var(N_1)` 来自平稳周期分布。它只是渐近近似，`t` 较小时误差最大。
- **星辉返还**：开启时（`c = 0.117`）按确定性额外抽数处理：`C_eff = C / (1 - c)`。

### 精确状态价值 `V(k, g, r)`
本项目还求解了每个瞬态到下一个 UP 五星的期望抽数。首步分析给出

```text
V(s) = 1 + Σ_{s' 非 UP} P(s, s') V(s')
```

由于小保底歪掉后进入 `g = 1`，而 `g = 1` 的下一个五星必定是 UP，系统可以一次反向递推闭合（等价写法 `V = (I − Q)⁻¹ 1`）。`V(0, 0, r)` 就是从明光计数 `r` 出发的期望周期长度；固定 `r` 后沿 `k` 的曲线显示保底进度值多少抽。相同数据可在**数据检查器 → 状态价值表**中查看。

## 优化与性能说明

- `(P0, P1)` 转移核现在按「与转移相关的字段」缓存（`mode`、`cr_variant`、触发向量、保底参数）。此前每个精确 bundle 会重建 8 次（7 个 `N_m` 各一次，再加 `X(t)`），现在全部复用同一次构造。
- 精确 bundle 本身按完整配置做 LRU 缓存。
- 前端用 `useDeferredValue` 延迟 1,500 条路径的蒙特卡洛批次，拖动收入/时间跨度滑块时不再卡顿。
- 实时模拟会话**只在抽卡链变化时**重置（`mode`、`cr_variant`、触发向量、保底参数、初始状态）。调整收入、时间跨度、目标命座或抽取意愿不再清空已累积的直方图。
- 切换语言只重绘 Canvas 文字，不重跑模拟。

## 「模型与理论」面板

仪表盘底部新增双语解释区，包含：

- 官方公示与实时精确量（`E[N_any]`、`E[N_1]`、综合不歪率、五星中 UP 占比、长期速率、相对 55.000% 的差值）；
- 明光计数平稳分布与校准触发率；
- 每个明光计数下的精确 `V(k, g, r)` 曲线；
- 五张理论卡片（风险率/保底、DTMC、更新过程/CLT、明光两模型、状态空间优化）与公式；
- 可点击的来源列表与免责声明。

## CLI 用法

导出四份可复现数据集（`exact_distributions.json`、`pull_cycles.csv`、`patch_trajectories.csv`、`convergence_log.csv`）：
```bash
.venv/bin/python -m backend.cli export --out ./exports --preset f2p --mode classic_5050 --cycles 100000 --sims 10000 --T 30 --seed 42
```

打印精确解析摘要：
```bash
.venv/bin/python -m backend.cli summary --mode capturing_radiance --cr-variant streak_reset --preset welkin --rebate
```

参数：
- `--preset`：`f2p`（10,400）、`welkin`（14,400）、`welkin_bp`（16,000）
- `--primogems`：每版本原石数覆盖值
- `--mode`：`classic_5050` 或 `capturing_radiance`
- `--cr-variant`：`counter_decrement`（默认）或 `streak_reset`
- `--official-55`：强制使用校准到官方 55.000% 的连胜重置模型
- `--rebate`：启用 `0.117` 星辉返还（`C_eff = C / (1 - c)`）
- `--q`：抽取意愿 `(0, 1]`（`< 1.0` 进入攒抽/库存模式）
- `--m`：目标命座（`1..7`，即 `C0..C6`）
- `--T`：时间跨度（`1..30` 个版本）

## API 新增

- `GET /api/model`：官方概率、支持的明光变体、校准后的连胜触发率，以及计数器变体能否达到 55.000%。
- `POST /api/exact` 现在额外返回 `meta.featured_share`、`meta.official`、`meta.state_value`。

## 导出数据格式

1. `exact_distributions.json`：`n_any`、`n1`、`nm`（`1..7`）与 `xt`（`t = 1..T`）的精确 PMF、CDF、矩与分位数，附更新过程 CLT 对照与 `meta`（含 `state_value`）。
2. `pull_cycles.csv`：`cycle_id, pulls_used, path_tag, pity_at_win, started_with_g, started_with_r, cumulative_pulls`。
3. `patch_trajectories.csv`：`sim_id, patch_t, fates_earned, fates_spent, wallet_end, featured_obtained_this_patch, cumulative_featured, end_k, end_g, end_r, banner_missed`。
4. `convergence_log.csv`：`sample_size_M, emp_mean, exact_mean, emp_std, exact_std, ks_statistic, l1_error`。

## 来源

以下官方公告与社区/学术工作用于论证模型选择：

- [米哈游——「捕获明光」机制 有问有答！](https://genshin.hoyoverse.com/zh-tw/news/detail/125274)（[英文版](https://genshin.hoyoverse.com/en/news/detail/125274)）
- [米哈游——祈愿概率公示](https://gs.hoyoverse.com/static/hk4e-official-gacha-probability-fe/index.html?lang=zh-cn)
- [Timesaver——原神保底系统说明（二手综述）](https://timesaver.gg/blog/genshin-pity-system-explained)
- [Resin-Compute——社区对 55.000% 综合概率的校准](https://github.com/Remus3/Resin-Compute)
- [Hou, Zhu & Zhang (2026), *State-Dependent Asymmetry in Soft-Pity Gacha Waiting-Time Models: Exact Recurrences, Tail Risk, and Featured-Target Extensions*, Symmetry 18(6), 1051](https://doi.org/10.3390/sym18061051)
- [NGA 社区统计——歪 +1、不歪 −1 的计数器模型](https://ngabbs.com/read.php?tid=42760190)
- [HoYoLAB 讨论——连续歪 3 次与 55% 综合概率](https://www.hoyolab.com/article/43323269)

计数器机制是社区根据统计反推的模型，并非官方伪代码。本项目把假设显式暴露出来，使数值后果可以被比较。这是一个非官方玩家项目；原神为米哈游的商标。

## 许可证

基于 [MIT License](LICENSE) 发布。
