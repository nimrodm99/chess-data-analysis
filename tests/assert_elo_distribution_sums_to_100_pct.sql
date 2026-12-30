-- Each (snapshot_date, country_code, time_control) Elo distribution must sum to ~100% (within rounding tolerance).
select
    snapshot_date,
    country_code,
    time_control,
    sum(player_pct) as pct_sum
from {{ ref('mart_country_elo_distribution') }}
group by snapshot_date, country_code, time_control
having sum(player_pct) < 99.5
    or sum(player_pct) > 100.5
