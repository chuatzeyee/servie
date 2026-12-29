from app import starter
from app.ticket_taxonomy import (
    CONTEXT_FAMILY,
    UNMATCHED_FAMILY,
    app_class,
    family,
    family_class,
    norm_group,
    topic_class,
)
from app.tickets import SOFTWARE_TOPIC


def test_every_shipped_topic_has_a_named_family():
    topics = {label for kind, _p, label, _pr in starter.DEFAULT_RULES if kind == "topic"}
    assert sorted(t for t in topics if family(t) == "Other topics") == []
    named = {t for listed in starter.TOPIC_FAMILIES.values() for t in listed}
    fallbacks = set(starter.TOPIC_FAMILIES[UNMATCHED_FAMILY])
    assert named - fallbacks == topics, "a family names a topic that no rule gives"
    assert SOFTWARE_TOPIC in topics


def test_from_category_labels_map_by_category_prefix():
    assert family("Hardware / Laptop (from category)") == "Hardware & Devices"
    assert family("Applications / Standard software (from category)") == "Software & Security"
    assert family("undefined / undefined (from category)") == "Unclassified"
    assert family("furniture (from category)") == "Facilities & Alerts"
    assert family("Infrastructure / Server (from category)") == "Network & Remote"
    assert {fam for _prefix, fam in starter.CATEGORY_FAMILIES} <= set(starter.TOPIC_FAMILIES)


def test_topic_and_app_classes():
    assert topic_class("Monitoring Alert") == "context"
    assert topic_class("Facilities or Building") == "context"
    assert topic_class("General Enquiry") == "fallback"
    assert topic_class("Unclassified (no description)") == "fallback"
    assert topic_class("Hardware / Laptop (from category)") == "fallback"
    assert topic_class("Printer Issue") == "demand"
    assert app_class("Unspecified") == "fallback"
    assert app_class("Tableau") == "demand"


def test_unknown_label_is_other_topics_demand():
    assert family("Some New AI Topic") == "Other topics"
    assert topic_class("Some New AI Topic") == "demand"


def test_family_classes():
    assert {CONTEXT_FAMILY, UNMATCHED_FAMILY} <= set(starter.TOPIC_FAMILIES)
    assert family_class("Facilities & Alerts") == "context"
    assert family_class("Unclassified") == "fallback"
    assert family_class("Accounts & Access") == "demand"
    assert family_class("Other topics") == "demand"


def test_family_and_topic_class_agree_for_fallback_topics():
    assert family("General Issue") == "Unclassified"
    assert family("Monitoring Alert") == "Facilities & Alerts"
    assert family("General Request") == "Unclassified"  # any fallback label, not just shipped


def test_an_unknown_group_is_kept_as_written():
    assert norm_group("  Network Team (Level 2) ") == "Network Team (Level 2)"
    assert norm_group("") == ""
    assert norm_group(None) == ""


def test_the_first_group_rule_found_names_the_team(monkeypatch):
    monkeypatch.setattr(starter, "GROUP_RULES", ((r"^Acme", "Vendors"), (r"^IT-(\w+)", r"\1"), (r"Desk", "Desk")))
    assert [norm_group(g) for g in ("Acme Desk", "IT-NETWORK 2", "Service Desk", "Payroll")] == [
        "Vendors", "NETWORK", "Desk", "Payroll"]
