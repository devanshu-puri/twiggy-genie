import pytest

from app.agent.graph import extract_turn_constraints


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("I have a peanut allergy", {"peanut"}),
        ("I'm lactose intolerant", {"dairy"}),
        ("peanuts make me sick", {"peanut"}),
        ("mujhe peanut se allergy hai", {"peanut"}),
        ("I can't eat gluten", {"gluten"}),
        ("allergic to dairy and soy", {"dairy", "soy"}),
        ("my friend has a nut allergy", {"peanut", "tree_nut"}),
    ],
)
def test_natural_allergy_phrasing_is_enforced(text: str, expected: set[str]) -> None:
    assert expected <= set(extract_turn_constraints(text).get("extra_allergens", []))


def test_wanted_dish_is_not_treated_as_an_allergen() -> None:
    delta = extract_turn_constraints("I have a peanut allergy, get me egg fried rice")
    assert delta["extra_allergens"] == ["peanut"]
