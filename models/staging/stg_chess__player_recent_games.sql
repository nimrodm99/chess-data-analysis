with source_data as (
    select * from {{ source('chess_bronze', 'bronze_player_recent_games') }}
)

select
    try_cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    lower(trim(username)) as username,
    trim(game_url) as game_url,
    lower(trim(time_class)) as time_class,
    try_cast(rated as boolean) as is_rated,
    try_cast(end_time_epoch as bigint) as end_time_epoch,
    to_timestamp(try_cast(end_time_epoch as bigint)) as ended_at,
    lower(trim(white_username)) as white_username,
    try_cast(white_rating as int) as white_rating,
    lower(trim(black_username)) as black_username,
    try_cast(black_rating as int) as black_rating,
    trim(rules) as rules,
    try_cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and game_url is not null
