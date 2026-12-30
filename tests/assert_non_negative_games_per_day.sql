-- Unbiased games/player/day cannot be negative.
select
    activity_snapshot_sk,
    country_code,
    time_control,
    sampled_games_per_player_per_day
from {{ ref('fct_country_game_activity') }}
where sampled_games_per_player_per_day < 0
