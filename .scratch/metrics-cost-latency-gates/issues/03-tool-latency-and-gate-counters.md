# 03 Tool latency and gate decision counters

Status: done
Blocked by: 01
Spec: ../spec.md

Record tool-call latency (label tool, outcome) in `RegistryToolRunner`; count Gate decisions (gate, decision after normalisation) in `safety.application.decide`. Tests with fake clock/classifiers; deny and checker-failure paths counted; arch contracts hold.
