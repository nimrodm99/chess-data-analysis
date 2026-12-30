-- Latest 9-bucket Elo rating histogram per country and time control.
with latest_date as (
    select max(snapshot_date) as max_snapshot_date
    from workspace.chess_com_dev.mart_country_elo_distribution
)

select
    d.snapshot_date,
    d.country_code,
    d.time_control,
    d.bucket_order,
    d.elo_bucket,
    d.player_count,
    d.player_pct
from workspace.chess_com_dev.mart_country_elo_distribution as d
inner join latest_date as l
    on d.snapshot_date = l.max_snapshot_date
order by d.country_code asc, d.time_control asc, d.bucket_order asc
