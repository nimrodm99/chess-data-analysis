{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='activity_snapshot_sk'
    )
}}

with activity as (
    select *
    from {{ ref('int_country_games_activity') }}
    {% if is_incremental() %}
        where snapshot_date >= (select coalesce(max(snapshot_date), to_date('1900-01-01')) from {{ this }})
    {% endif %}
)

select
    {{ dbt_utils.generate_surrogate_key(['snapshot_date', 'country_code', 'time_control']) }} as activity_snapshot_sk,
    snapshot_date,
    country_code,
    time_control,
    sampled_activity_players,
    active_players_30d,
    total_games_in_window,
    lookback_days,
    sampled_games_per_player_per_day
from activity
