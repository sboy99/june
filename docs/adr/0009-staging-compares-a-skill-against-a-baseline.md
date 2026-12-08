# Staging compares a Skill against a no-Skill baseline

The design doc says staging replays a Skill's tests in the Sandbox, then runs a small-model judge and human review. We decided replay runs each test twice, once without the Skill and once with it in context, under the Unattended Policy narrowed to the Skill's Tool ceiling. A Skill stages only if it passes more tests than the baseline and regresses none. The judge then checks only the body, for secrets and for instructions that widen scope.

We considered requiring only that the tests pass, and leaving quality to the judge. A test the model already passes alone proves nothing about the Skill, so a pass-only rule would stage Skills that add tokens and no value. A judge reading the body cannot tell whether it helps, and it is the weakest check against a model-written draft. Only the comparison backs the exit criterion that a mined Skill raises its task's eval score.

Consequences: each staging run costs twice the model calls and Sandbox time; tests must be deterministic, so the miner aborts a draft that cannot produce at least 2 of them; a task the model already does well can never stage a Skill, which is intended; and a flaky test can block a good Skill, so replay uses fixed seeds where the provider allows them.
