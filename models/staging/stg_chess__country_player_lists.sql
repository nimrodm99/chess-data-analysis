with source_data as (
    select * from {{ source('chess_bronze', 'bronze_country_player_lists') }}
)

select
    cast(snapshot_date as date) as snapshot_date,
    upper(trim(country_code)) as country_code,
    cast(api_listed_players as bigint) as api_listed_players,
    cast(is_capped_10k as boolean) as is_capped_10k,
    cast(sample_size_requested as int) as sample_size_requested,
    cast(sample_size_fetched as int) as sample_size_fetched,
    coalesce(lower(trim(api_status)), 'ok') as api_status,
    cast(_ingested_at as timestamp) as ingested_at,
    _file_sha256
from source_data
where snapshot_date is not null
    and country_code is not null
