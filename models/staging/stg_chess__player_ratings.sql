with source_data as (
    select * from {{ source('chess_bronze', 'bronze_player_ratings') }}
)

select
    cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    lower(trim(username)) as username,
    cast(rapid_rating as int) as rapid_rating,
    cast(rapid_best_rating as int) as rapid_best_rating,
    cast(rapid_best_game_url as string) as rapid_best_game_url,
    cast(rapid_wins as int) as rapid_wins,
    cast(rapid_losses as int) as rapid_losses,
    cast(rapid_draws as int) as rapid_draws,
    cast(rapid_last_date_epoch as bigint) as rapid_last_date_epoch,
    cast(blitz_rating as int) as blitz_rating,
    cast(blitz_best_rating as int) as blitz_best_rating,
    cast(blitz_best_game_url as string) as blitz_best_game_url,
    cast(blitz_wins as int) as blitz_wins,
    cast(blitz_losses as int) as blitz_losses,
    cast(blitz_draws as int) as blitz_draws,
    cast(blitz_last_date_epoch as bigint) as blitz_last_date_epoch,
    cast(bullet_rating as int) as bullet_rating,
    cast(bullet_best_rating as int) as bullet_best_rating,
    cast(bullet_best_game_url as string) as bullet_best_game_url,
    cast(bullet_wins as int) as bullet_wins,
    cast(bullet_losses as int) as bullet_losses,
    cast(bullet_draws as int) as bullet_draws,
    cast(bullet_last_date_epoch as bigint) as bullet_last_date_epoch,
    cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and country_code is not null
    and username is not null
