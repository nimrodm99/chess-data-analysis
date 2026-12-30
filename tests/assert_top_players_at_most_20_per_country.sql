-- mart_country_top_players must contain at most 20 sampled players per country/time-control/date.
select
    snapshot_date,
    country_code,
    time_control,
    count(*) as row_cnt
from {{ ref('mart_country_top_players') }}
group by snapshot_date, country_code, time_control
having count(*) > 20
