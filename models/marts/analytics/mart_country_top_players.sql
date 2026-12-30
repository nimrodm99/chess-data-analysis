with ranked_players as (
    select
        f.snapshot_date,
        f.country_code,
        c.country_name_en,
        c.country_name_he,
        f.time_control,
        f.username,
        f.rating,
        f.best_rating,
        f.total_games,
        f.win_rate_pct,
        f.best_game_url,
        concat('https://www.chess.com/member/', f.username) as profile_url,
        concat('https://www.chess.com/games/archive/', f.username) as recent_games_url,
        row_number() over (
            partition by f.snapshot_date, f.country_code, f.time_control
            order by f.rating desc, f.total_games desc, f.username asc
        ) as rank_in_country
    from {{ ref('fct_player_rating_snapshots') }} as f
    inner join {{ ref('dim_country') }} as c
        on f.country_code = c.country_code
)

select
    snapshot_date,
    country_code,
    country_name_en,
    country_name_he,
    time_control,
    rank_in_country,
    username,
    rating,
    best_rating,
    total_games,
    win_rate_pct,
    profile_url,
    recent_games_url,
    best_game_url
from ranked_players
where rank_in_country <= 20
