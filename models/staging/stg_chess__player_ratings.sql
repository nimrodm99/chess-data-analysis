with source_data as (
    select * from {{ source('chess_bronze', 'bronze_player_ratings') }}
)

select
    try_cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    lower(trim(username)) as username,
    try_cast(rapid_rating as int) as rapid_rating,
    try_cast(rapid_best_rating as int) as rapid_best_rating,
    cast(rapid_best_game_url as string) as rapid_best_game_url,
    try_cast(rapid_wins as int) as rapid_wins,
    try_cast(rapid_losses as int) as rapid_losses,
    try_cast(rapid_draws as int) as rapid_draws,
    try_cast(rapid_last_date_epoch as bigint) as rapid_last_date_epoch,
    try_cast(blitz_rating as int) as blitz_rating,
    try_cast(blitz_best_rating as int) as blitz_best_rating,
    cast(blitz_best_game_url as string) as blitz_best_game_url,
    try_cast(blitz_wins as int) as blitz_wins,
    try_cast(blitz_losses as int) as blitz_losses,
    try_cast(blitz_draws as int) as blitz_draws,
    try_cast(blitz_last_date_epoch as bigint) as blitz_last_date_epoch,
    try_cast(bullet_rating as int) as bullet_rating,
    try_cast(bullet_best_rating as int) as bullet_best_rating,
    cast(bullet_best_game_url as string) as bullet_best_game_url,
    try_cast(bullet_wins as int) as bullet_wins,
    try_cast(bullet_losses as int) as bullet_losses,
    try_cast(bullet_draws as int) as bullet_draws,
    try_cast(bullet_last_date_epoch as bigint) as bullet_last_date_epoch,
    try_cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and country_code is not null
    and username is not null
