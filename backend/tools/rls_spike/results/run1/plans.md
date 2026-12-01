# RLS 스파이크 실행 계획 (EXPLAIN ANALYZE, BUFFERS, COSTS OFF)

## rls_off

### rls_off / opp_list / 문장 1

```text
Limit (actual time=6.804..7.451 rows=50.00 loops=1)
  Buffers: shared hit=2857 read=342
  ->  Nested Loop (actual time=0.164..7.397 rows=800.00 loops=1)
        Buffers: shared hit=2857 read=342
        ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.053..4.323 rows=800.00 loops=1)
              Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
              Filter: (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[]))
              Rows Removed by Filter: 3996
              Index Searches: 1
              Buffers: shared hit=488 read=311
        ->  Memoize (actual time=0.003..0.003 rows=1.00 loops=800)
              Cache Key: o.account_id
              Cache Mode: logical
              Hits: 0  Misses: 800  Evictions: 0  Overflows: 0  Memory Usage: 123kB
              Buffers: shared hit=2369 read=31
              ->  Index Scan using spike_account_pkey on spike_account acc (actual time=0.002..0.002 rows=1.00 loops=800)
                    Index Cond: (id = o.account_id)
                    Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                    Index Searches: 800
                    Buffers: shared hit=2369 read=31
Planning:
  Buffers: shared hit=276 read=3
Planning Time: 0.922 ms
Execution Time: 7.513 ms
```

### rls_off / opp_list / 문장 2

```text
Aggregate (actual time=0.593..0.593 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.036..0.400 rows=5000.00 loops=1)
        Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[])) AND (status = 'OPEN'::text))
        Heap Fetches: 0
        Index Searches: 4
        Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.083 ms
Execution Time: 0.614 ms
```

### rls_off / opp_list_all / 문장 1

```text
Limit (actual time=13.365..15.871 rows=50.00 loops=1)
  Buffers: shared hit=1683 read=182
  ->  Gather Merge (actual time=13.198..15.849 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1683 read=182
        ->  Sort (actual time=11.352..11.425 rows=794.50 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1683 read=182
              Worker 0:  Sort Method: top-N heapsort  Memory: 238kB
              ->  Parallel Seq Scan on spike_opportunity o (actual time=0.096..5.694 rows=25000.00 loops=2)
                    Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                    Rows Removed by Filter: 25000
                    Buffers: shared hit=1637 read=182
Planning Time: 0.053 ms
Execution Time: 15.910 ms
```

### rls_off / opp_list_all / 문장 2

```text
Aggregate (actual time=5.574..5.575 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.013..3.664 rows=50000.00 loops=1)
        Index Cond: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=61
Planning Time: 0.055 ms
Execution Time: 5.592 ms
```

### rls_off / pipeline_agg / 문장 1

```text
Sort (actual time=9.312..9.313 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=9.295..9.298 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.747..3.228 rows=30000.00 loops=1)
              Recheck Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
              Heap Blocks: exact=909
              Buffers: shared hit=976
              ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.671..0.671 rows=30000.00 loops=1)
                    Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
                    Index Searches: 9
                    Buffers: shared hit=67
Planning:
  Buffers: shared hit=21 read=2
Planning Time: 0.141 ms
Execution Time: 9.344 ms
```

### rls_off / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=27.885..31.148 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=5060 read=72 written=58
  ->  Gather Merge (actual time=27.878..31.114 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5060 read=72 written=58
        ->  Sort (actual time=24.919..24.924 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=5060 read=72 written=58
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=24.848..24.859 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=5030 read=72 written=58
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Parallel Hash Join (actual time=12.108..21.285 rows=17854.33 loops=3)
                          Hash Cond: (a.opportunity_id = o.id)
                          Buffers: shared hit=5030 read=72 written=58
                          ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=3.745..8.073 rows=17854.33 loops=3)
                                Recheck Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                Heap Blocks: exact=1157
                                Buffers: shared hit=3211 read=72 written=58
                                Worker 0:  Heap Blocks: exact=834
                                Worker 1:  Heap Blocks: exact=989
                                ->  Bitmap Index Scan on ix_spike_act_time (actual time=3.388..3.388 rows=53563.00 loops=1)
                                      Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Index Searches: 1
                                      Buffers: shared hit=231 read=72 written=58
                          ->  Parallel Hash (actual time=8.148..8.148 rows=16666.67 loops=3)
                                Buckets: 65536  Batches: 1  Memory Usage: 4480kB
                                Buffers: shared hit=1819
                                ->  Parallel Seq Scan on spike_opportunity o (actual time=0.009..3.747 rows=16666.67 loops=3)
                                      Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                                      Rows Removed by Filter: 16667
                                      Buffers: shared hit=1819
Planning:
  Buffers: shared hit=99 read=2
Planning Time: 0.333 ms
Execution Time: 31.190 ms
```

## rls_on

### rls_on / opp_list / 문장 1

```text
Limit (actual time=2.642..2.808 rows=50.00 loops=1)
  Buffers: shared hit=3199
  ->  Result (actual time=0.031..2.776 rows=800.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
        Buffers: shared hit=3199
        ->  Nested Loop (actual time=0.027..2.711 rows=800.00 loops=1)
              Buffers: shared hit=3199
              ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.018..1.593 rows=800.00 loops=1)
                    Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
                    Filter: (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[]))
                    Rows Removed by Filter: 3996
                    Index Searches: 1
                    Buffers: shared hit=799
              ->  Index Scan using spike_account_pkey on spike_account acc (actual time=0.001..0.001 rows=1.00 loops=800)
                    Index Cond: (id = o.account_id)
                    Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                    Index Searches: 800
                    Buffers: shared hit=2400
Planning:
  Buffers: shared hit=294
Planning Time: 0.731 ms
Execution Time: 2.840 ms
```

### rls_on / opp_list / 문장 2

```text
Aggregate (actual time=1.101..1.101 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Result (actual time=0.030..0.846 rows=5000.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
        Buffers: shared hit=15
        ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.028..0.497 rows=5000.00 loops=1)
              Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[])) AND (status = 'OPEN'::text))
              Heap Fetches: 0
              Index Searches: 4
              Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.107 ms
Execution Time: 1.125 ms
```

### rls_on / opp_list_all / 문장 1

```text
Limit (actual time=17.624..19.427 rows=50.00 loops=1)
  Buffers: shared hit=1865
  ->  Gather Merge (actual time=17.468..19.404 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1865
        ->  Sort (actual time=15.069..15.118 rows=791.50 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1865
              Worker 0:  Sort Method: top-N heapsort  Memory: 238kB
              ->  Result (actual time=0.014..8.003 rows=25000.00 loops=2)
                    One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                    Buffers: shared hit=1819
                    ->  Parallel Seq Scan on spike_opportunity o (actual time=0.008..4.978 rows=25000.00 loops=2)
                          Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                          Rows Removed by Filter: 25000
                          Buffers: shared hit=1819
Planning Time: 0.112 ms
Execution Time: 19.513 ms
```

### rls_on / opp_list_all / 문장 2

```text
Aggregate (actual time=8.156..8.157 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Result (actual time=0.014..6.281 rows=50000.00 loops=1)
        One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
        Buffers: shared hit=61
        ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.011..3.385 rows=50000.00 loops=1)
              Index Cond: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
              Heap Fetches: 0
              Index Searches: 1
              Buffers: shared hit=61
Planning Time: 0.056 ms
Execution Time: 8.174 ms
```

### rls_on / pipeline_agg / 문장 1

```text
Sort (actual time=10.856..10.857 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=10.841..10.843 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Result (actual time=0.708..5.637 rows=30000.00 loops=1)
              One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
              Buffers: shared hit=976
              ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.704..3.226 rows=30000.00 loops=1)
                    Recheck Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
                    Heap Blocks: exact=909
                    Buffers: shared hit=976
                    ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.632..0.632 rows=30000.00 loops=1)
                          Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND ((status)::text = 'OPEN'::text))
                          Index Searches: 9
                          Buffers: shared hit=67
Planning:
  Buffers: shared hit=23
Planning Time: 0.116 ms
Execution Time: 10.886 ms
```

### rls_on / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=28.243..30.937 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=5131
  ->  Gather Merge (actual time=28.234..30.901 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5131
        ->  Sort (actual time=25.829..25.835 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=5131
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=25.763..25.776 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=5101
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Result (actual time=10.000..21.641 rows=17854.33 loops=3)
                          One-Time Filter: ((current_setting('app.company_id'::text))::uuid = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                          Buffers: shared hit=5101
                          ->  Parallel Hash Join (actual time=9.997..20.180 rows=17854.33 loops=3)
                                Hash Cond: (a.opportunity_id = o.id)
                                Buffers: shared hit=5101
                                ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=3.041..7.778 rows=17854.33 loops=3)
                                      Recheck Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Heap Blocks: exact=983
                                      Buffers: shared hit=3282
                                      Worker 0:  Heap Blocks: exact=1048
                                      Worker 1:  Heap Blocks: exact=949
                                      ->  Bitmap Index Scan on ix_spike_act_time (actual time=2.717..2.717 rows=53563.00 loops=1)
                                            Index Cond: ((company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                            Index Searches: 1
                                            Buffers: shared hit=302
                                ->  Parallel Hash (actual time=6.780..6.780 rows=16666.67 loops=3)
                                      Buckets: 65536  Batches: 1  Memory Usage: 4480kB
                                      Buffers: shared hit=1819
                                      ->  Parallel Seq Scan on spike_opportunity o (actual time=0.006..3.020 rows=16666.67 loops=3)
                                            Filter: (company_id = '01a22c68-dcbd-72c6-897c-1f5d0770ce87'::uuid)
                                            Rows Removed by Filter: 16667
                                            Buffers: shared hit=1819
Planning:
  Buffers: shared hit=101
Planning Time: 0.394 ms
Execution Time: 30.984 ms
```

## rls_only

### rls_only / opp_list / 문장 1

```text
Limit (actual time=3.696..3.955 rows=50.00 loops=1)
  Buffers: shared hit=3199
  ->  Nested Loop (actual time=0.073..3.917 rows=800.00 loops=1)
        Buffers: shared hit=3199
        ->  Index Scan using ix_spike_opp_list on spike_opportunity o (actual time=0.022..1.858 rows=800.00 loops=1)
              Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
              Filter: (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[]))
              Rows Removed by Filter: 3996
              Index Searches: 1
              Buffers: shared hit=799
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
  Buffers: shared hit=297
Planning Time: 0.838 ms
Execution Time: 4.012 ms
```

### rls_only / opp_list / 문장 2

```text
Aggregate (actual time=0.587..0.588 rows=1.00 loops=1)
  Buffers: shared hit=15
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.028..0.387 rows=5000.00 loops=1)
        Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (owner_user_id = ANY ('{01a22c68-dcc1-78ef-bbb5-68a0409f2c21,01a22c68-dcc1-7915-ba86-a7c0da720b36,01a22c68-dcc1-78ea-b70f-8213e7b92996,01a22c68-dcc1-78fa-893c-2652d7feaf74,01a22c68-dcc1-78ec-b868-adfd20d339ca}'::uuid[])) AND (status = 'OPEN'::text))
        Heap Fetches: 0
        Index Searches: 4
        Buffers: shared hit=15
Planning:
  Buffers: shared hit=6
Planning Time: 0.082 ms
Execution Time: 0.608 ms
```

### rls_only / opp_list_all / 문장 1

```text
Limit (actual time=28.006..29.835 rows=50.00 loops=1)
  Buffers: shared hit=1865
  ->  Gather Merge (actual time=27.823..29.801 rows=800.00 loops=1)
        Workers Planned: 1
        Workers Launched: 1
        Buffers: shared hit=1865
        ->  Sort (actual time=26.256..26.317 rows=791.50 loops=2)
              Sort Key: updated_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 234kB
              Buffers: shared hit=1865
              Worker 0:  Sort Method: top-N heapsort  Memory: 238kB
              ->  Parallel Seq Scan on spike_opportunity o (actual time=0.007..20.456 rows=25000.00 loops=2)
                    Filter: (company_id = (current_setting('app.company_id'::text))::uuid)
                    Rows Removed by Filter: 25000
                    Buffers: shared hit=1819
Planning Time: 0.056 ms
Execution Time: 29.864 ms
```

### rls_only / opp_list_all / 문장 2

```text
Aggregate (actual time=6.063..6.064 rows=1.00 loops=1)
  Buffers: shared hit=61
  ->  Index Only Scan using ix_spike_opp_owner on spike_opportunity o (actual time=0.014..3.901 rows=50000.00 loops=1)
        Index Cond: (company_id = (current_setting('app.company_id'::text))::uuid)
        Heap Fetches: 0
        Index Searches: 1
        Buffers: shared hit=61
Planning Time: 0.067 ms
Execution Time: 6.078 ms
```

### rls_only / pipeline_agg / 문장 1

```text
Sort (actual time=10.421..10.422 rows=5.00 loops=1)
  Sort Key: stage
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=979
  ->  HashAggregate (actual time=10.401..10.403 rows=5.00 loops=1)
        Group Key: stage
        Batches: 1  Memory Usage: 32kB
        Buffers: shared hit=976
        ->  Bitmap Heap Scan on spike_opportunity o (actual time=0.826..3.661 rows=30000.00 loops=1)
              Recheck Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
              Heap Blocks: exact=909
              Buffers: shared hit=976
              ->  Bitmap Index Scan on ix_spike_opp_owner (actual time=0.743..0.743 rows=30000.00 loops=1)
                    Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND ((status)::text = 'OPEN'::text))
                    Index Searches: 9
                    Buffers: shared hit=67
Planning:
  Buffers: shared hit=23
Planning Time: 0.122 ms
Execution Time: 10.448 ms
```

### rls_only / activity_agg / 문장 1

```text
Finalize GroupAggregate (actual time=37.796..40.462 rows=80.00 loops=1)
  Group Key: o.owner_user_id, a.activity_type
  Buffers: shared hit=5131
  ->  Gather Merge (actual time=37.790..40.427 rows=240.00 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5131
        ->  Sort (actual time=35.199..35.205 rows=80.00 loops=3)
              Sort Key: o.owner_user_id, a.activity_type
              Sort Method: quicksort  Memory: 28kB
              Buffers: shared hit=5131
              Worker 0:  Sort Method: quicksort  Memory: 28kB
              Worker 1:  Sort Method: quicksort  Memory: 28kB
              ->  Partial HashAggregate (actual time=35.120..35.132 rows=80.00 loops=3)
                    Group Key: o.owner_user_id, a.activity_type
                    Batches: 1  Memory Usage: 40kB
                    Buffers: shared hit=5101
                    Worker 0:  Batches: 1  Memory Usage: 40kB
                    Worker 1:  Batches: 1  Memory Usage: 40kB
                    ->  Parallel Hash Join (actual time=23.857..31.805 rows=17854.33 loops=3)
                          Hash Cond: (a.opportunity_id = o.id)
                          Buffers: shared hit=5101
                          ->  Parallel Bitmap Heap Scan on spike_activity a (actual time=3.211..6.980 rows=17854.33 loops=3)
                                Recheck Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                Heap Blocks: exact=1077
                                Buffers: shared hit=3282
                                Worker 0:  Heap Blocks: exact=887
                                Worker 1:  Heap Blocks: exact=1016
                                ->  Bitmap Index Scan on ix_spike_act_time (actual time=2.840..2.841 rows=53563.00 loops=1)
                                      Index Cond: ((company_id = (current_setting('app.company_id'::text))::uuid) AND (occurred_at >= '2026-09-01 00:00:00+00'::timestamp with time zone))
                                      Index Searches: 1
                                      Buffers: shared hit=302
                          ->  Parallel Hash (actual time=20.471..20.472 rows=16666.67 loops=3)
                                Buckets: 65536  Batches: 1  Memory Usage: 4480kB
                                Buffers: shared hit=1819
                                ->  Parallel Seq Scan on spike_opportunity o (actual time=0.010..16.178 rows=16666.67 loops=3)
                                      Filter: (company_id = (current_setting('app.company_id'::text))::uuid)
                                      Rows Removed by Filter: 16667
                                      Buffers: shared hit=1819
Planning:
  Buffers: shared hit=101
Planning Time: 0.446 ms
Execution Time: 40.507 ms
```
