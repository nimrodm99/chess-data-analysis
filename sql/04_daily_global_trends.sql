-- Longitudinal daily trend of global weighted mean Elo and sampled game activity.
select
    snapshot_date,
    time_control,
    countries_reported,
    total_rated_players,
    unweighted_global_mean_rating,
    weighted_global_mean_rating,
    avg_country_median_rating,
    avg_games_per_player_per_day
from workspace.chess_com_dev.mart_daily_trends
order by snapshot_date desc, time_control asc
