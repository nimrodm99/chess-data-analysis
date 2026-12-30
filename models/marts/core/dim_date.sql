with date_spine as (
    select explode(sequence(to_date('2026-01-01'), to_date('2028-12-31'), interval 1 day)) as date_day
)

select
    date_day,
    year(date_day) as calendar_year,
    quarter(date_day) as calendar_quarter,
    month(date_day) as calendar_month,
    day(date_day) as day_of_month,
    dayofweek(date_day) as day_of_week_num,
    date_format(date_day, 'EEEE') as day_name_en,
    date_format(date_day, 'yyyy-MM') as year_month,
    coalesce(dayofweek(date_day) in (6, 7), false) as is_israel_weekend,
    coalesce(dayofweek(date_day) in (1, 7), false) as is_global_weekend
from date_spine
