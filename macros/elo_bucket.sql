{% macro assign_elo_bucket(rating_expr) %}
case
    when {{ rating_expr }} is null then null
    when {{ rating_expr }} < 800 then '<800'
    when {{ rating_expr }} < 1000 then '800-999'
    when {{ rating_expr }} < 1200 then '1000-1199'
    when {{ rating_expr }} < 1400 then '1200-1399'
    when {{ rating_expr }} < 1600 then '1400-1599'
    when {{ rating_expr }} < 1800 then '1600-1799'
    when {{ rating_expr }} < 2000 then '1800-1999'
    when {{ rating_expr }} < 2200 then '2000-2199'
    else '2200+'
end
{% endmacro %}

{% macro assign_elo_bucket_order(rating_expr) %}
case
    when {{ rating_expr }} is null then null
    when {{ rating_expr }} < 800 then 1
    when {{ rating_expr }} < 1000 then 2
    when {{ rating_expr }} < 1200 then 3
    when {{ rating_expr }} < 1400 then 4
    when {{ rating_expr }} < 1600 then 5
    when {{ rating_expr }} < 1800 then 6
    when {{ rating_expr }} < 2000 then 7
    when {{ rating_expr }} < 2200 then 8
    else 9
end
{% endmacro %}
