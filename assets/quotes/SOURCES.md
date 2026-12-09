# Quote image sources

Images are cropped from the papers' PDFs by `tools/crop_quotes.py` (regions defined in `tools/quotes.json`).
Page = PDF page index (1-based) / printed page number.

| id  | Paper | PDF page | Printed page | Passage |
|-----|-------|----------|--------------|---------|
| q01 | DCQCN (Zhu et al., SIGCOMM 2015) | 1 | 523 | Sec. 1, CPU cost of TCP stacks |
| q02 | DCQCN | 2 | 524 | Sec. 2.1, latency (TCP 25.4 us vs RDMA 1.7 us) |
| q03 | DCQCN | 2-3 | 524-525 | Sec. 2.2, PAUSE per port; unfairness |
| q04 | DCQCN | 3 | 525 | Sec. 2.2, victim flow |
| q05 | DCQCN | 4 | 526 | Sec. 3.1, NP algorithm (one CNP per N us) |
| q06 | DCQCN | 4 | 526 | Sec. 3.1, RP algorithm, Eq. (1) |
| q07 | DCQCN | 6 | 528 | Sec. 4, ECN before PFC, t_ECN |
| q08 | DCQCN | 10 | 532 | Sec. 6.2, PAUSE counts (6 million vs 3000) |
| q09 | DCQCN (Zhu et al., SIGCOMM 2015) | 2 | 524 | Sec. 1, RoCEv2 needs a lossless network; PFC pauses the upstream device |
| q10 | Deadlock paper | 1 | 92 | Sec. 1, CBD definition and Fig. 1 |
| q11 | Deadlock paper | 1 | 92 | Sec. 1, deadlocks do not automatically break |
| q12 | Deadlock paper | 2 | 93 | Sec. 2, paused links form a cycle |
| q13 | DCQCN | 4 | 526 | Sec. 3.1, CP marks above a threshold; CNP is per flow |

Regenerate: `.venv/bin/python tools/crop_quotes.py` (PDFs expected in the parent folder of the repo; not copied here).
