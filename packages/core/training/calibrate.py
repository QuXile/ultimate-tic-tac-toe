"""对网页快速模拟的原始计数拟合候选系数。变量顺序与 calibration.ts 对应。"""
import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax


def features(rule, x):
    win, draw, lose = np.log(x[:, 3:6] * x[:, 6:] + .5).T
    ply, budget = x[:, 1], np.log10(x[:, 6]/10000)
    lead, tie = (win - lose)/2, draw - (win + lose)/2
    one, gap = np.ones(len(x)), np.abs(lead)
    if rule == "local-lines":
        late = np.clip((ply - 12)/46, 0, 1)
        advantage = [lead, one, late, late*lead, budget*lead]
        tie_terms = [one, tie, late, late*tie, gap, late*gap, budget, budget*gap, budget*tie]
        offset = 0
    else:
        late = np.clip((ply - 12)/38, 0, 1)
        early = 1 - late
        advantage = [early, late*lead, late*budget*lead, np.tanh(lead)]
        tie_terms = [early, early*tie, early*gap, early*budget, late, late*tie, late*gap, late*budget,
                     early*late, np.maximum(0, tie), budget*gap]
        offset = .15 * early * lead
    return np.column_stack(advantage), np.column_stack(tie_terms), offset


def fit(rule, batches):
    x = np.array([row + [batch["visits"]] for batch in batches for row in batch["predictions"]])
    if rule == "standard":
        # 报告按行棋方记，标准规则的校准公式按先手记。
        second = x[:, 1] % 2 == 1
        x[second, 2] = 2 - x[second, 2]
        x[second, 3:6] = x[second, 5:2:-1]
    else:
        x = x[x[:, 1] >= 7]
    y = np.eye(3)[x[:, 2].astype(int)]
    a, d, offset = features(rule, x)
    n = a.shape[1]

    def objective(coef):
        v = a @ coef[:n] + offset
        p = softmax(np.stack((v, d @ coef[n:], -v), axis=1), axis=1)
        diff = p - y
        gradient = np.r_[a.T @ (diff[:, 0] - diff[:, 2]), d.T @ diff[:, 1]] + coef
        return -np.sum(y*np.log(p + 1e-20)) + .5*np.sum(coef**2), gradient

    result = minimize(objective, np.zeros(n + d.shape[1]), jac=True, method="BFGS", tol=1e-5)
    if np.linalg.norm(result.jac) > 1e-3:
        raise ValueError(result.message)
    return dict(samples=len(x), advantage=result.x[:n].tolist(), draw=result.x[n:].tolist())
