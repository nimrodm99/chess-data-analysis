with deduped_ratings as (
    select
        *,
        row_number() over (
            partition by snapshot_date, country_code, username
            order by ingested_at desc
        ) as row_num
    from {{ ref('stg_chess__player_ratings') }}
),

latest_per_player as (
    select *
    from deduped_ratings
    where row_num = 1
),

unpivoted as (
    select
        snapshot_date,
        country_code,
        username,
        'rapid' as time_control,
        rapid_rating as rating,
        rapid_best_rating as best_rating,
        rapid_best_game_url as best_game_url,
        coalesce(rapid_wins, 0) as wins,
        coalesce(rapid_losses, 0) as losses,
        coalesce(rapid_draws, 0) as draws,
        rapid_last_date_epoch as last_game_epoch,
        ingested_at
    from latest_per_player

    union all

    select
        snapshot_date,
        country_code,
        username,
        'blitz' as time_control,
        blitz_rating as rating,
        blitz_best_rating as best_rating,
        blitz_best_game_url as best_game_url,
        coalesce(blitz_wins, 0) as wins,
        coalesce(blitz_losses, 0) as losses,
        coalesce(blitz_draws, 0) as draws,
        blitz_last_date_epoch as last_game_epoch,
        ingested_at
    from latest_per_player

    union all

    select
        snapshot_date,
        country_code,
        username,
        'bullet' as time_control,
        bullet_rating as rating,
        bullet_best_rating as best_rating,
        bullet_best_game_url as best_game_url,
        coalesce(bullet_wins, 0) as wins,
        coalesce(bullet_losses, 0) as losses,
        coalesce(bullet_draws, 0) as draws,
        bullet_last_date_epoch as last_game_epoch,
        ingested_at
    from latest_per_player
),

enriched as (
    select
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
        wins + losses + draws as total_games,
        {{ safe_win_rate_pct('wins', 'losses', 'draws') }} as win_rate_pct,
        case
            when last_game_epoch is not null then to_timestamp(last_game_epoch)
            else null
        end as last_game_at,
        coalesce(
            last_game_epoch is not null
            and last_game_epoch >= unix_timestamp(cast(snapshot_date as timestamp)) - (90 * 86400),
            false
        ) as is_active_90d,
        case
            when rating is null then 'unrated_in_time_control'
            when not {{ is_plausible_elo('rating') }} then 'implausible_rating'
            else 'ok'
        end as outlier_reason,
        {{ is_plausible_elo('rating') }} as is_valid_rating,
        {{ assign_elo_bucket('rating') }} as elo_bucket,
        {{ assign_elo_bucket_order('rating') }} as elo_bucket_order,
        ingested_at
    from unpivoted
)

select * from enriched
