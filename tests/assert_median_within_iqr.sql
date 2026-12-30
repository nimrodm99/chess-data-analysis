-- Median rating must always lie within the interquartile range [p25_rating, p75_rating].
select
    snapshot_date,
    country_code,
    time_control,
    p25_rating,
    median_rating,
    p75_rating
from {{ ref('mart_country_summary') }}
where median_rating < p25_rating
    or median_rating > p75_rating
