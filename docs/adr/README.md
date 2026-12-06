# Architecture Decision Records

One file per decision: `NNNN-short-title.md`, numbered in order. Write one whenever we choose a runtime, a
storage/persistence approach, an acquisition method, a hosting/offline approach, or abandon an approach.

**ADRs are append-only.** Never rewrite an accepted ADR's decision. If we change direction, write a NEW ADR
that says what changed and why (with the evidence), set it to `Supersedes: NNNN`, and edit only the old ADR's
Status line to `Superseded by NNNN`. Failed experiments are worth an ADR too ("Rejected").

## Template

```
# NNNN. Title

Status: Proposed | Accepted | Rejected | Superseded by NNNN
Date: YYYY-MM-DD
Supersedes: NNNN (optional)

## Context
What problem, what constraints, what we measured.

## Options considered
Each with evidence (links, test output, screenshots).

## Decision
What we do, exact versions/APIs.

## Consequences
What gets easier/harder, risks, what to test next.

## Evidence
Commands run, results, URLs.
```

## Index
| # | Title | Status |
|---|---|---|
| 0003 | Acquisition: can a browser fetch Archive.org downloads directly? | Proposed (research complete; relay + downloads implemented per 0006) |
| 0005 | v86 as Windows 9x runtime candidate and as the exact-save-state runtime | Accepted |
| 0006 | Serving the app and relaying acquisitions on the living-room box | Accepted |
