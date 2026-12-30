with source_data as (
    select * from {{ source('chess_bronze', 'bronze_player_games_activity') }}
)

select
    cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    lower(trim(username)) as username,
    cast(lookback_days as int) as lookback_days,
    cast(games_30d_rapid as int) as games_30d_rapid,
    cast(games_30d_blitz as int) as games_30d_blitz,
    cast(games_30d_bullet as int) as games_30d_bullet,
    cast(games_30d_other as int) as games_30d_other,
    cast(games_30d_total as int) as games_30d_total,
    cast(api_fetch_ok as boolean) as api_fetch_ok,
    cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and country_code is not null
    and username is not null
