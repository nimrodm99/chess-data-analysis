{% macro is_plausible_elo(rating_expr) %}
({{ rating_expr }} is not null and {{ rating_expr }} between 100 and 3500)
{% endmacro %}

{% macro safe_win_rate_pct(wins_expr, losses_expr, draws_expr) %}
case
    when (coalesce({{ wins_expr }}, 0) + coalesce({{ losses_expr }}, 0) + coalesce({{ draws_expr }}, 0)) > 0
        then round(
            100.0 * coalesce({{ wins_expr }}, 0)
            / (coalesce({{ wins_expr }}, 0) + coalesce({{ losses_expr }}, 0) + coalesce({{ draws_expr }}, 0)),
            2
        )
    else null
end
{% endmacro %}
