-- Top 20 strongest sampled players per country with links to recent Chess.com games.
with latest_date as (
    select max(snapshot_date) as max_snapshot_date
    from workspace.chess_com_dev.mart_country_top_players
)

select
    t.snapshot_date,
    t.country_code,
    t.country_name_en,
    t.time_control,
    t.rank_in_country,
    t.username,
    t.rating,
    t.best_rating,
    t.total_games,
    t.win_rate_pct,
    t.recent_games_url
from workspace.chess_com_dev.mart_country_top_players as t
inner join latest_date as l
    on t.snapshot_date = l.max_snapshot_date
order by t.country_code asc, t.time_control asc, t.rank_in_country asc
