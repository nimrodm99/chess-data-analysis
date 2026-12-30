-- All valid player ratings in the Gold fact table must fall within plausible Elo bounds [100, 3500].
select
    rating_snapshot_sk,
    country_code,
    username,
    time_control,
    rating
from {{ ref('fct_player_rating_snapshots') }}
where rating < 100
    or rating > 3500
