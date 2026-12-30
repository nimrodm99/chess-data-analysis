with country_daily as (
    select
        snapshot_date,
        time_control,
        count(distinct country_code) as countries_reported,
        sum(rated_players_count) as total_rated_players,
        round(avg(mean_rating), 1) as unweighted_global_mean_rating,
        round(sum(mean_rating * rated_players_count) / nullif(sum(rated_players_count), 0), 1) as weighted_global_mean_rating,
        round(avg(median_rating), 1) as avg_country_median_rating,
        round(avg(sampled_games_per_player_per_day), 4) as avg_games_per_player_per_day
    from {{ ref('mart_country_summary') }}
    group by snapshot_date, time_control
)

select
    snapshot_date,
    time_control,
    countries_reported,
    total_rated_players,
    unweighted_global_mean_rating,
    weighted_global_mean_rating,
    avg_country_median_rating,
    avg_games_per_player_per_day
from country_daily
