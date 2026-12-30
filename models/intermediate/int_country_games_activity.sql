with deduped_activity as (
    select
        *,
        row_number() over (
            partition by snapshot_date, country_code, username
            order by ingested_at desc
        ) as row_num
    from {{ ref('stg_chess__player_games_activity') }}
),

clean_activity as (
    select *
    from deduped_activity
    where row_num = 1
        and api_fetch_ok = true
),

unpivoted_activity as (
    select
        snapshot_date,
        country_code,
        username,
        'rapid' as time_control,
        coalesce(lookback_days, 30) as lookback_days,
        greatest(coalesce(games_30d_rapid, 0), 0) as games_in_window
    from clean_activity

    union all

    select
        snapshot_date,
        country_code,
        username,
        'blitz' as time_control,
        coalesce(lookback_days, 30) as lookback_days,
        greatest(coalesce(games_30d_blitz, 0), 0) as games_in_window
    from clean_activity

    union all

    select
        snapshot_date,
        country_code,
        username,
        'bullet' as time_control,
        coalesce(lookback_days, 30) as lookback_days,
        greatest(coalesce(games_30d_bullet, 0), 0) as games_in_window
    from clean_activity

    union all

    select
        snapshot_date,
        country_code,
        username,
        'all' as time_control,
        coalesce(lookback_days, 30) as lookback_days,
        greatest(coalesce(games_30d_total, 0), 0) as games_in_window
    from clean_activity
)

select
    snapshot_date,
    country_code,
    time_control,
    count(*) as sampled_activity_players,
    sum(case when games_in_window > 0 then 1 else 0 end) as active_players_30d,
    sum(games_in_window) as total_games_in_window,
    max(lookback_days) as lookback_days,
    round(
        sum(games_in_window) * 1.0 / nullif(count(*) * max(lookback_days), 0),
        4
    ) as sampled_games_per_player_per_day
from unpivoted_activity
group by snapshot_date, country_code, time_control
