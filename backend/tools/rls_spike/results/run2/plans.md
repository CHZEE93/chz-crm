# RLS 스파이크 실행 계획 (EXPLAIN ANALYZE, BUFFERS, COSTS OFF)

## rls_only

### rls_only / opp_list / 문장 1

```text
Limit (actual time=3.851..4.212 rows=50.00 loops=1)
  Buffers: shared hit=3131 read=68
  ->  Nested Loop (actual time=0.079..4.178 rows=800.00 loops=1)
        Buffers: shared hit=3131 read=68
        ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.034..2.151 rows=800.00 loops=1)
              Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
              Filter: (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[]))
              Rows Removed by Filter: 3996
              Index Searches: 1
              Buffers: shared hit=731 read=68
        ->  Memoize (actual time=0.002..0.002 rows=1.00 loops=800)
              Cache Key: o.account_id
              Cache Mode: logical
              Hits: 0  Misses: 800  Evictions: 0  Overflows: 0  Memory Usage: 123kB
              Buffers: shared hit=2400
              ->  Index Scan using spike_account_pkey on spike_account acc (actual time=0.002..0.002 rows=1.00 loops=800)
                    Index Cond: (id = o.account_id)
                    Filter: (company_id = (current_setting('app.company_id'::text))::uuid)
                    Index Searches: 800
                    Buffers: shared hit=2400
Planning:
  Buffers: shared hit=296 read=1
Planning Time: 0.785 ms
Execution Time: 4.287 ms
```

### rls_only / opp_list / 문장 2

```text
Aggregate (actual time=0.644..0.645 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.031..0.431 rows=5000.00 loops=1)
        Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[])) AND (status = 'OPEN'::text))
        Heap Fetches: 0
        Index Searches: 4
        Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.124 ms
Execution Time: 0.670 ms
```

### rls_only / opp_list_all / 문장 1

```text
Limit (actual time=30.503..32.947 rows=50.00 loops=1)
  Buffers: shared hit=1865
  ->  Gather Merge (actual time=30.320..32.923 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1865
        ->  Sort (actual time=28.224..28.284 rows=761.00 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1865
              Worker 0:  Sort Method: top-N heapsort  Memory: 233kB
              ->  Parallel Seq Scan on spike_opportunity o (actual time=0.013..22.062 rows=25000.00 loops=2)
                    Filter: (company_id = (current_setting('app.company_id'::text))::uuid)
                    Rows Removed by Filter: 25000
                    Buffers: shared hit=1819
Planning Time: 0.161 ms
Execution Time: 33.033 ms
```

### rls_only / opp_list_all / 문장 2

```text
Aggregate (actual time=6.861..6.862 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.020..4.435 rows=50000.00 loops=1)
        Index Cond: (company_id = (current_setting('app.company_id'::text))::uuid)
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=61
Planning Time: 0.085 ms
Execution Time: 6.882 ms
```

### rls_only / pipeline_agg / 문장 1

```text
Sort (actual time=9.452..9.453 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=9.432..9.435 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.769..3.272 rows=30000.00 loops=1)
              Recheck Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
              Heap Blocks: exact=909
              Buffers: shared hit=976
              ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.695..0.695 rows=30000.00 loops=1)
                    Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
                    Index Searches: 9
                    Buffers: shared hit=67
Planning:
  Buffers: shared hit=21 read=2
Planning Time: 0.144 ms
Execution Time: 9.479 ms
```

### rls_only / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=38.625..41.948 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=4342 read=790 written=391
  ->  Gather Merge (actual time=38.617..41.906 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=4342 read=790 written=391
        ->  Sort (actual time=36.383..36.390 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=4342 read=790 written=391
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=36.294..36.310 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=4312 read=790 written=391
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Parallel Hash Join (actual time=22.174..32.694 rows=17854.33 loops=3)
                          Hash Cond: (a.opportunity_id = o.id)
                          Buffers: shared hit=4312 read=790 written=391
                          ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=4.670..10.330 rows=17854.33 loops=3)
                                Recheck Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                Heap Blocks: exact=1126
                                Buffers: shared hit=2493 read=790 written=391
                                Worker 0:  Heap Blocks: exact=1129
                                Worker 1:  Heap Blocks: exact=725
                                ->  Bitmap Index Scan on ix_spike_act_time (actual time=4.242..4.242 rows=53563.00 loops=1)
                                      Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Index Searches: 1
                                      Buffers: shared hit=148 read=155
                          ->  Parallel Hash (actual time=17.306..17.307 rows=16666.67 loops=3)
                                Buckets: 65536  Batches: 1  Memory Usage: 4480kB
                                Buffers: shared hit=1819
                                ->  Parallel Seq Scan on spike_opportunity o (actual time=0.011..13.165 rows=16666.67 loops=3)
                                      Filter: (company_id = (current_setting('app.company_id'::text))::uuid)
                                      Rows Removed by Filter: 16667
                                      Buffers: shared hit=1819
Planning:
  Buffers: shared hit=101
Planning Time: 0.421 ms
Execution Time: 41.996 ms
```

## rls_on

### rls_on / opp_list / 문장 1

```text
Limit (actual time=3.454..3.690 rows=50.00 loops=1)
  Buffers: shared hit=3199
  ->  Result (actual time=0.041..3.640 rows=800.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
        Buffers: shared hit=3199
        ->  Nested Loop (actual time=0.037..3.538 rows=800.00 loops=1)
              Buffers: shared hit=3199
              ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.028..2.087 rows=800.00 loops=1)
                    Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
                    Filter: (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[]))
                    Rows Removed by Filter: 3996
                    Index Searches: 1
                    Buffers: shared hit=799
              ->  Index Scan using spike_account_pkey on spike_account acc (actual time=0.001..0.001 rows=1.00 loops=800)
                    Index Cond: (id = o.account_id)
                    Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                    Index Searches: 800
                    Buffers: shared hit=2400
Planning:
  Buffers: shared hit=294
Planning Time: 1.352 ms
Execution Time: 3.743 ms
```

### rls_on / opp_list / 문장 2

```text
Aggregate (actual time=0.821..0.822 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Result (actual time=0.028..0.634 rows=5000.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
        Buffers: shared hit=15
        ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.025..0.352 rows=5000.00 loops=1)
              Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[])) AND (status = 'OPEN'::text))
              Heap Fetches: 0
              Index Searches: 4
              Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.096 ms
Execution Time: 0.846 ms
```

### rls_on / opp_list_all / 문장 1

```text
Limit (actual time=14.334..16.405 rows=50.00 loops=1)
  Buffers: shared hit=1865
  ->  Gather Merge (actual time=14.093..16.382 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1865
        ->  Sort (actual time=12.516..12.603 rows=791.50 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1865
              Worker 0:  Sort Method: top-N heapsort  Memory: 238kB
              ->  Result (actual time=0.026..6.780 rows=25000.00 loops=2)
                    One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                    Buffers: shared hit=1819
                    ->  Parallel Seq Scan on spike_opportunity o (actual time=0.023..4.384 rows=25000.00 loops=2)
                          Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                          Rows Removed by Filter: 25000
                          Buffers: shared hit=1819
Planning Time: 0.059 ms
Execution Time: 16.464 ms
```

### rls_on / opp_list_all / 문장 2

```text
Aggregate (actual time=7.849..7.849 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Result (actual time=0.016..5.929 rows=50000.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
        Buffers: shared hit=61
        ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.012..3.126 rows=50000.00 loops=1)
              Index Cond: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
              Heap Fetches: 0
              Index Searches: 1
              Buffers: shared hit=61
Planning Time: 0.060 ms
Execution Time: 7.865 ms
```

### rls_on / pipeline_agg / 문장 1

```text
Sort (actual time=10.873..10.875 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=10.860..10.862 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Result (actual time=0.758..5.668 rows=30000.00 loops=1)
              One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
              Buffers: shared hit=976
              ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.754..3.198 rows=30000.00 loops=1)
                    Recheck Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
                    Heap Blocks: exact=909
                    Buffers: shared hit=976
                    ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.680..0.681 rows=30000.00 loops=1)
                          Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
                          Index Searches: 9
                          Buffers: shared hit=67
Planning:
  Buffers: shared hit=23
Planning Time: 0.118 ms
Execution Time: 10.900 ms
```

### rls_on / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=32.306..36.086 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=5131
  ->  Gather Merge (actual time=32.298..36.050 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5131
        ->  Sort (actual time=29.814..29.821 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=5131
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=29.751..29.764 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=5101
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Result (actual time=10.703..24.825 rows=17854.33 loops=3)
                          One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                          Buffers: shared hit=5101
                          ->  Parallel Hash Join (actual time=10.699..22.951 rows=17854.33 loops=3)
                                Hash Cond: (a.opportunity_id = o.id)
                                Buffers: shared hit=5101
                                ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=3.387..8.744 rows=17854.33 loops=3)
                                      Recheck Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Heap Blocks: exact=1135
                                      Buffers: shared hit=3282
                                      Worker 0:  Heap Blocks: exact=958
                                      Worker 1:  Heap Blocks: exact=887
                                      ->  Bitmap Index Scan on ix_spike_act_time (actual time=2.943..2.943 rows=53563.00 loops=1)
                                            Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                            Index Searches: 1
                                            Buffers: shared hit=302
                                ->  Parallel Hash (actual time=7.049..7.050 rows=16666.67 loops=3)
                                      Buckets: 65536  Batches: 1  Memory Usage: 4480kB
                                      Buffers: shared hit=1819
                                      ->  Parallel Seq Scan on spike_opportunity o (actual time=0.008..3.178 rows=16666.67 loops=3)
                                            Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                                            Rows Removed by Filter: 16667
                                            Buffers: shared hit=1819
Planning:
  Buffers: shared hit=101
Planning Time: 0.322 ms
Execution Time: 36.125 ms
```

## rls_off

### rls_off / opp_list / 문장 1

```text
Limit (actual time=3.200..3.392 rows=50.00 loops=1)
  Buffers: shared hit=3199
  ->  Nested Loop (actual time=0.073..3.357 rows=800.00 loops=1)
        Buffers: shared hit=3199
        ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.028..1.746 rows=800.00 loops=1)
              Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
              Filter: (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[]))
              Rows Removed by Filter: 3996
              Index Searches: 1
              Buffers: shared hit=799
        ->  Memoize (actual time=0.002..0.002 rows=1.00 loops=800)
              Cache Key: o.account_id
              Cache Mode: logical
              Hits: 0  Misses: 800  Evictions: 0  Overflows: 0  Memory Usage: 123kB
              Buffers: shared hit=2400
              ->  Index Scan using spike_account_pkey on spike_account acc (actual time=0.001..0.001 rows=1.00 loops=800)
                    Index Cond: (id = o.account_id)
                    Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                    Index Searches: 800
                    Buffers: shared hit=2400
Planning:
  Buffers: shared hit=279
Planning Time: 0.685 ms
Execution Time: 3.426 ms
```

### rls_off / opp_list / 문장 2

```text
Aggregate (actual time=0.647..0.648 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.032..0.443 rows=5000.00 loops=1)
        Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (owner_user_id = ANY ('{01a22c6a-c411-75fe-b55d-0b949a2b567c,01a22c6a-c411-7627-8edd-3c9cfc97610f,01a22c6a-c411-75f9-929f-1d04259581e8,01a22c6a-c411-760a-9839-ebd6ce5a391a,01a22c6a-c411-75fc-b6f6-be57842e37c8}'::uuid[])) AND (status = 'OPEN'::text))
        Heap Fetches: 0
        Index Searches: 4
        Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.078 ms
Execution Time: 0.669 ms
```

### rls_off / opp_list_all / 문장 1

```text
Limit (actual time=11.400..13.164 rows=50.00 loops=1)
  Buffers: shared hit=1865
  ->  Gather Merge (actual time=11.246..13.134 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1865
        ->  Sort (actual time=9.653..9.698 rows=791.50 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1865
              Worker 0:  Sort Method: top-N heapsort  Memory: 238kB
              ->  Parallel Seq Scan on spike_opportunity o (actual time=0.007..4.613 rows=25000.00 loops=2)
                    Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                    Rows Removed by Filter: 25000
                    Buffers: shared hit=1819
Planning Time: 0.055 ms
Execution Time: 13.195 ms
```

### rls_off / opp_list_all / 문장 2

```text
Aggregate (actual time=5.641..5.642 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.013..3.527 rows=50000.00 loops=1)
        Index Cond: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=61
Planning Time: 0.060 ms
Execution Time: 5.658 ms
```

### rls_off / pipeline_agg / 문장 1

```text
Sort (actual time=9.567..9.568 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=9.551..9.553 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.742..3.346 rows=30000.00 loops=1)
              Recheck Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
              Heap Blocks: exact=909
              Buffers: shared hit=976
              ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.668..0.668 rows=30000.00 loops=1)
                    Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND ((status)::text = 'OPEN'::text))
                    Index Searches: 9
                    Buffers: shared hit=67
Planning:
  Buffers: shared hit=23
Planning Time: 0.124 ms
Execution Time: 9.597 ms
```

### rls_off / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=27.489..30.928 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=5132
  ->  Gather Merge (actual time=27.483..30.877 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5132
        ->  Sort (actual time=24.850..24.857 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=5132
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=24.783..24.795 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=5102
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Parallel Hash Join (actual time=11.174..20.968 rows=17854.33 loops=3)
                          Hash Cond: (a.opportunity_id = o.id)
                          Buffers: shared hit=5102
                          ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=3.159..7.713 rows=17854.33 loops=3)
                                Recheck Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                Heap Blocks: exact=794
                                Buffers: shared hit=3283
                                Worker 0:  Heap Blocks: exact=930
                                Worker 1:  Heap Blocks: exact=1256
                                ->  Bitmap Index Scan on ix_spike_act_time (actual time=2.771..2.772 rows=53563.00 loops=1)
                                      Index Cond: ((company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Index Searches: 1
                                      Buffers: shared hit=303
                          ->  Parallel Hash (actual time=7.754..7.754 rows=16666.67 loops=3)
                                Buckets: 65536  Batches: 1  Memory Usage: 4448kB
                                Buffers: shared hit=1819
                                ->  Parallel Seq Scan on spike_opportunity o (actual time=0.008..3.224 rows=16666.67 loops=3)
                                      Filter: (company_id = '01a22c6a-c40d-738d-b8fd-73196985ce60'::uuid)
                                      Rows Removed by Filter: 16667
                                      Buffers: shared hit=1819
Planning:
  Buffers: shared hit=101
Planning Time: 0.342 ms
Execution Time: 30.977 ms
```
