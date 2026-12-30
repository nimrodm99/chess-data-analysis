with country_tc_dates as (
    select distinct
        snapshot_date,
        country_code,
        time_control
    from {{ ref('fct_player_rating_snapshots') }}
),

buckets as (
    select * from {{ ref('seed_elo_buckets') }}
),

bucket_counts as (
    select
        snapshot_date,
        country_code,
        time_control,
        elo_bucket,
        count(*) as player_count
    from {{ ref('fct_player_rating_snapshots') }}
    group by snapshot_date, country_code, time_control, elo_bucket
),

country_totals as (
    select
        snapshot_date,
        country_code,
        time_control,
        count(*) as total_rated_players
    from {{ ref('fct_player_rating_snapshots') }}
    group by snapshot_date, country_code, time_control
)

select
    d.snapshot_date,
    d.country_code,
    d.time_control,
    b.elo_bucket,
    b.bucket_order,
    b.label_en as bucket_label_en,
    b.label_he as bucket_label_he,
    coalesce(bc.player_count, 0) as player_count,
    t.total_rated_players,
    round(
        coalesce(bc.player_count, 0) * 100.0 / nullif(t.total_rated_players, 0),
        2
    ) as player_pct
from country_tc_dates as d
cross join buckets as b
inner join country_totals as t
    on d.snapshot_date = t.snapshot_date
    and d.country_code = t.country_code
    and d.time_control = t.time_control
left join bucket_counts as bc
    on d.snapshot_date = bc.snapshot_date
    and d.country_code = bc.country_code
    and d.time_control = bc.time_control
    and b.elo_bucket = bc.elo_bucket
