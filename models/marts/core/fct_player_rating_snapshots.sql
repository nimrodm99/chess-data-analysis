{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='rating_snapshot_sk'
    )
}}

with silver_ratings as (
    select *
    from {{ ref('int_player_ratings_cleansed') }}
    where is_valid_rating = true
    {% if is_incremental() %}
        and snapshot_date >= (select coalesce(max(snapshot_date), to_date('1900-01-01')) from {{ this }})
    {% endif %}
)

select
    {{ dbt_utils.generate_surrogate_key(['snapshot_date', 'country_code', 'username', 'time_control']) }} as rating_snapshot_sk,
    snapshot_date,
    country_code,
    username,
    time_control,
    rating,
    best_rating,
    best_game_url,
    wins,
    losses,
    draws,
    total_games,
    win_rate_pct,
    last_game_at,
    is_active_90d,
    elo_bucket,
    elo_bucket_order,
    ingested_at
from silver_ratings
