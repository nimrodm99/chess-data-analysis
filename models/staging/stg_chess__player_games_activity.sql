with source_data as (
    select * from {{ source('chess_bronze', 'bronze_player_games_activity') }}
)

select
    try_cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    lower(trim(username)) as username,
    try_cast(lookback_days as int) as lookback_days,
    try_cast(games_30d_rapid as int) as games_30d_rapid,
    try_cast(games_30d_blitz as int) as games_30d_blitz,
    try_cast(games_30d_bullet as int) as games_30d_bullet,
    try_cast(games_30d_other as int) as games_30d_other,
    try_cast(games_30d_total as int) as games_30d_total,
    try_cast(api_fetch_ok as boolean) as api_fetch_ok,
    try_cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and country_code is not null
    and username is not null
