with rating_agg as (
    select
        snapshot_date,
        country_code,
        time_control,
        count(*) as rated_players_count,
        round(avg(rating), 1) as mean_rating,
        round(percentile_cont(0.5) within group (order by rating), 1) as median_rating,
        round(percentile_cont(0.25) within group (order by rating), 1) as p25_rating,
        round(percentile_cont(0.75) within group (order by rating), 1) as p75_rating,
        round(stddev(rating), 1) as stddev_rating,
        max(rating) as max_sampled_rating,
        sum(case when is_active_90d = true then 1 else 0 end) as active_90d_count
    from {{ ref('fct_player_rating_snapshots') }}
    group by snapshot_date, country_code, time_control
),

lists_deduped as (
    select
        snapshot_date,
        country_code,
        api_listed_players,
        is_capped_10k,
        sample_size_fetched,
        row_number() over (
            partition by snapshot_date, country_code
            order by ingested_at desc
        ) as row_num
    from {{ ref('stg_chess__country_player_lists') }}
),

lists as (
    select
        snapshot_date,
        country_code,
        api_listed_players,
        is_capped_10k,
        sample_size_fetched
    from lists_deduped
    where row_num = 1
),

countries as (
    select * from {{ ref('dim_country') }}
),

activity as (
    select * from {{ ref('fct_country_game_activity') }}
)

select
    r.snapshot_date,
    r.country_code,
    c.country_name_en,
    c.country_name_he,
    c.region_en,
    c.region_he,
    c.population_2024,
    c.flag_emoji,
    c.is_israel,
    r.time_control,
    coalesce(l.api_listed_players, 0) as api_listed_players,
    coalesce(l.is_capped_10k, false) as is_country_list_capped,
    coalesce(l.sample_size_fetched, r.rated_players_count) as sampled_players_total,
    r.rated_players_count,
    r.active_90d_count,
    round(
        coalesce(l.api_listed_players, 0) * 100.0 / nullif(c.population_2024, 0),
        6
    ) as listed_players_pct_population,
    round(
        coalesce(l.api_listed_players, 0) * 100000.0 / nullif(c.population_2024, 0),
        2
    ) as listed_players_per_100k_pop,
    r.mean_rating,
    r.median_rating,
    r.p25_rating,
    r.p75_rating,
    r.stddev_rating,
    r.max_sampled_rating,
    coalesce(a.sampled_activity_players, 0) as sampled_activity_players,
    coalesce(a.sampled_games_per_player_per_day, 0.0) as sampled_games_per_player_per_day,
    round(
        coalesce(a.sampled_games_per_player_per_day, 0.0) * coalesce(l.api_listed_players, 0),
        1
    ) as estimated_listed_games_per_day
from rating_agg as r
inner join countries as c
    on r.country_code = c.country_code
left join lists as l
    on r.snapshot_date = l.snapshot_date
    and r.country_code = l.country_code
left join activity as a
    on r.snapshot_date = a.snapshot_date
    and r.country_code = a.country_code
    and r.time_control = a.time_control
