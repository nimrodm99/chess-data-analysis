-- Latest country leaderboard across Rapid, Blitz, and Bullet time controls.
with latest_date as (
    select max(snapshot_date) as max_snapshot_date
    from workspace.chess_com_dev.mart_country_summary
)

select
    s.snapshot_date,
    s.country_code,
    s.country_name_en,
    s.time_control,
    s.api_listed_players,
    s.is_country_list_capped,
    s.listed_players_pct_population,
    s.sampled_players_total,
    s.rated_players_count,
    s.mean_rating,
    s.median_rating,
    s.p25_rating,
    s.p75_rating,
    s.sampled_games_per_player_per_day
from workspace.chess_com_dev.mart_country_summary as s
inner join latest_date as l
    on s.snapshot_date = l.max_snapshot_date
order by s.time_control asc, s.mean_rating desc
