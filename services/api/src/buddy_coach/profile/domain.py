"""Pure profile and goal rules. No I/O, no framework imports."""

from __future__ import annotations

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import date
from enum import StrEnum

from buddy_coach.core.errors import ValidationFailedError

MIN_AGE_YEARS = 18  # adults only at launch (see SECURITY.md)
MAX_GOAL_HORIZON_DAYS = 3 * 365
MIN_WEIGHT_KG = 30.0
MAX_WEIGHT_KG = 300.0


class TargetNotBelowWeightError(ValidationFailedError):
    """A weight-loss target that is not below the current weight."""

    code = "target_not_below_weight"


class TargetNotAboveWeightError(ValidationFailedError):
    """A weight-gain target that is not above the current weight."""

    code = "target_not_above_weight"


class Sex(StrEnum):
    """Sex used for energy-expenditure equations."""

    MALE = "male"
    FEMALE = "female"


class ExperienceLevel(StrEnum):
    """Training experience."""

    BEGINNER = "beginner"
    INTERMEDIATE = "intermediate"
    ADVANCED = "advanced"
    ELITE = "elite"


class CoachStyle(StrEnum):
    """How the coach talks to the user."""

    FRIENDLY = "friendly"
    STRICT = "strict"
    DATA_DRIVEN = "data_driven"


class DailyMovement(StrEnum):
    """An ordinary day outside training: job, commuting, errands and walks."""

    MOSTLY_SITTING = "mostly_sitting"
    PARTLY_ON_FEET = "partly_on_feet"
    MOSTLY_ON_FEET = "mostly_on_feet"
    PHYSICAL_WORK = "physical_work"


class HealthPoint(StrEnum):
    """Points of the health check that call for a doctor's word or for care before training
    (ADR-0035). The topics follow the PAR-Q+, the wording of the apps is our own."""

    HEART_CONDITION = "heart_condition"
    CHEST_PAIN = "chest_pain"
    HIGH_BLOOD_PRESSURE = "high_blood_pressure"
    DIZZINESS_FAINTING = "dizziness_fainting"
    INSULIN_DIABETES = "insulin_diabetes"
    LONG_TERM_ILLNESS = "long_term_illness"
    PREGNANCY_BIRTH = "pregnancy_birth"
    BONE_JOINT = "bone_joint"
    INJURY = "injury"
    SUPERVISED_ONLY = "supervised_only"


CLEARABLE_POINTS = frozenset(HealthPoint) - {HealthPoint.SUPERVISED_ONLY}
"""Points a doctor can clear. "Only under supervision" is a doctor's word itself: it ends when the
athlete takes the point back."""


class BodyArea(StrEnum):
    """Where a current injury is."""

    NECK = "neck"
    SHOULDER = "shoulder"
    ARM_HAND = "arm_hand"
    BACK = "back"
    HIP = "hip"
    KNEE = "knee"
    LOWER_LEG_FOOT = "lower_leg_foot"
    OTHER = "other"


class DietType(StrEnum):
    """What the athlete eats. Halal and kosher can show a belief, so the AI
    provider never gets these names."""

    EVERYTHING = "everything"
    VEGETARIAN = "vegetarian"
    VEGAN = "vegan"
    PESCETARIAN = "pescetarian"
    HALAL = "halal"
    KOSHER = "kosher"


class Allergen(StrEnum):
    """The 14 allergens that the EU (Regulation 1169/2011, Annex II) and Switzerland (LIV, Annex 6)
    have declared on food, and any other, without its name."""

    GLUTEN = "gluten"
    CRUSTACEANS = "crustaceans"
    EGGS = "eggs"
    FISH = "fish"
    PEANUTS = "peanuts"
    SOYA = "soya"
    MILK = "milk"
    NUTS = "nuts"
    CELERY = "celery"
    MUSTARD = "mustard"
    SESAME = "sesame"
    SULPHITES = "sulphites"
    LUPIN = "lupin"
    MOLLUSCS = "molluscs"
    OTHER = "other"


class GoalType(StrEnum):
    """What the user wants to achieve."""

    LOSE_WEIGHT = "lose_weight"
    GAIN_WEIGHT = "gain_weight"
    MAINTAIN_WEIGHT = "maintain_weight"
    RECOMPOSITION = "recomposition"
    ENDURANCE_EVENT = "endurance_event"
    MOUNTAIN_SPORT = "mountain_sport"
    STRENGTH = "strength"
    GENERAL_FITNESS = "general_fitness"


class Sport(StrEnum):
    """Sports the coach can plan for."""

    RUNNING = "running"
    CYCLING = "cycling"
    SWIMMING = "swimming"
    TRIATHLON = "triathlon"
    HIKING = "hiking"
    SKI_TOURING = "ski_touring"
    ALPINE_SKIING = "alpine_skiing"
    CLIMBING = "climbing"
    STRENGTH = "strength"
    OTHER = "other"


ENDURANCE_SPORTS = frozenset({Sport.RUNNING, Sport.CYCLING, Sport.SWIMMING, Sport.TRIATHLON})
MOUNTAIN_SPORTS = frozenset({Sport.HIKING, Sport.SKI_TOURING, Sport.ALPINE_SKIING, Sport.CLIMBING})
WEIGHT_GOALS = frozenset({GoalType.LOSE_WEIGHT, GoalType.GAIN_WEIGHT})
BODY_GOALS = WEIGHT_GOALS | {GoalType.MAINTAIN_WEIGHT, GoalType.RECOMPOSITION}
"""Goals about the body's weight or shape."""
EVENT_GOALS = frozenset({GoalType.ENDURANCE_EVENT, GoalType.MOUNTAIN_SPORT})
"""Goals whose target date is the day of an event (the training plan's races)."""


class GoalPriority(StrEnum):
    """A user has at most one active primary goal."""

    PRIMARY = "primary"
    SECONDARY = "secondary"


class GoalStatus(StrEnum):
    """Lifecycle of a goal."""

    ACTIVE = "active"
    ACHIEVED = "achieved"
    ABANDONED = "abandoned"


def in_order[E: StrEnum](kind: type[E], values: Iterable[E]) -> list[E]:
    """Each value once, in the order of its enum."""
    chosen = set(values)
    return [member for member in kind if member in chosen]


@dataclass(frozen=True, slots=True)
class HealthCheck:
    """The answers of the health check. ``points`` None: not asked; empty: nothing applies."""

    points: Collection[HealthPoint] | None = None
    injury_areas: Collection[BodyArea] | None = None
    cleared: Collection[HealthPoint] | None = None
    """The points the athlete says a doctor has cleared for training."""

    def consistent(self) -> HealthCheck:
        """Without what belongs to a point that is not (any more) given: an injured area without an
        injury, or a doctor's word about another point. So a point that comes back is open again."""
        if self.points is None:
            return HealthCheck()
        injured = HealthPoint.INJURY in self.points
        cleared = CLEARABLE_POINTS.intersection(self.points, self.cleared or ())
        return HealthCheck(
            points=in_order(HealthPoint, self.points),
            injury_areas=in_order(BodyArea, self.injury_areas or ()) if injured else None,
            cleared=in_order(HealthPoint, cleared) or None,
        )

    @property
    def open_points(self) -> frozenset[HealthPoint]:
        """The points no doctor has cleared."""
        return frozenset(self.points or ()) - (CLEARABLE_POINTS & frozenset(self.cleared or ()))

    @property
    def safe_start(self) -> bool:
        """The training plan stays easy and short while any point is open."""
        return bool(self.open_points)

    @property
    def pregnancy_or_birth(self) -> bool:
        """No weight loss then, whatever a doctor says about training."""
        return HealthPoint.PREGNANCY_BIRTH in (self.points or ())


def validate_weight_loss(goal_type: GoalType, health: HealthCheck) -> None:
    """Refuse a goal to lose weight during a pregnancy and in the months after a birth."""
    if goal_type is GoalType.LOSE_WEIGHT and health.pregnancy_or_birth:
        raise ValidationFailedError(
            "Buddy Coach sets no goal to lose weight during a pregnancy or in the months after a "
            "birth. Your doctor or midwife can advise you.",
            reason="no_weight_loss_now",
        )


def age_on(birth_year: int, today: date) -> int:
    """Age in whole years, assuming a mid-year birthday when only the year is known."""
    return today.year - birth_year - (1 if (today.month, today.day) < (7, 1) else 0)


def validate_adult(birth_year: int, today: date) -> None:
    """Reject users under the minimum age."""
    if age_on(birth_year, today) < MIN_AGE_YEARS:
        raise ValidationFailedError(
            f"Buddy Coach is for people aged {MIN_AGE_YEARS} and over.", reason="under_age"
        )


@dataclass(frozen=True, slots=True)
class GoalSpec:
    """The fields of a goal that business rules look at."""

    goal_type: GoalType
    sport: Sport | None = None
    target_weight_kg: float | None = None
    target_date: date | None = None
    event_distance_km: float | None = None


def validate_goal(
    spec: GoalSpec,
    today: date,
    current_weight_kg: float | None,
    *,
    check_date: bool = True,
    check_weight_direction: bool = True,
) -> None:
    """Check a goal against business rules. Raises ValidationFailedError with a clear reason.

    An edit leaves out the checks against today and the current weight for a target date or
    target weight it does not change, so a goal whose date has passed or whose weight was
    reached can still be renamed."""
    if check_date and spec.target_date is not None:
        if spec.target_date <= today:
            raise ValidationFailedError(
                "The target date must be in the future.", reason="goal_date_past"
            )
        if (spec.target_date - today).days > MAX_GOAL_HORIZON_DAYS:
            raise ValidationFailedError(
                "The target date must be within 3 years.", reason="goal_date_far"
            )

    if spec.goal_type in WEIGHT_GOALS:
        _validate_weight_goal(spec, current_weight_kg if check_weight_direction else None)
    elif spec.target_weight_kg is not None and spec.goal_type is not GoalType.RECOMPOSITION:
        raise ValidationFailedError("A target weight only applies to weight goals.")

    if spec.goal_type is GoalType.ENDURANCE_EVENT:
        if spec.sport not in ENDURANCE_SPORTS:
            raise ValidationFailedError(
                "An endurance event needs a sport: running, cycling, swimming or triathlon."
            )
        if spec.target_date is None:
            raise ValidationFailedError("An endurance event needs a target date.")
    elif spec.event_distance_km is not None:
        raise ValidationFailedError("An event distance only applies to endurance events.")

    if spec.goal_type is GoalType.MOUNTAIN_SPORT and spec.sport not in MOUNTAIN_SPORTS:
        raise ValidationFailedError(
            "A mountain goal needs a sport: hiking, ski touring, alpine skiing or climbing."
        )


def validate_date_change(goal_type: GoalType, stored: date | None, today: date) -> None:
    """The date of a race stays once it has come: the training plan keeps the days after it quiet,
    which it could not after the date was moved to the next race."""
    if goal_type in EVENT_GOALS and stored is not None and stored <= today:
        raise ValidationFailedError(
            "The day of this event has come, so its date stays. Add a new goal for the next one.",
            reason="goal_date_reached",
        )


def _validate_weight_goal(spec: GoalSpec, current_weight_kg: float | None) -> None:
    target = spec.target_weight_kg
    if target is None:
        raise ValidationFailedError("A weight goal needs a target weight.")
    if not MIN_WEIGHT_KG <= target <= MAX_WEIGHT_KG:
        raise ValidationFailedError(
            f"The target weight must be between {MIN_WEIGHT_KG:.0f} and {MAX_WEIGHT_KG:.0f} kg."
        )
    if current_weight_kg is None:
        return
    if spec.goal_type is GoalType.LOSE_WEIGHT and target >= current_weight_kg:
        raise TargetNotBelowWeightError(
            "To lose weight, the target must be below your current weight."
        )
    if spec.goal_type is GoalType.GAIN_WEIGHT and target <= current_weight_kg:
        raise TargetNotAboveWeightError(
            "To gain weight, the target must be above your current weight."
        )


@dataclass(frozen=True, slots=True)
class AthleteSnapshot:
    """What other modules may know about an athlete: body data, time zone and main goal.

    A plain value, so other modules never touch the profile module's tables.
    """

    birth_year: int
    sex: Sex
    height_cm: float
    weight_kg: float
    timezone: str
    experience: ExperienceLevel
    available_days_per_week: int
    minutes_per_session: int
    primary_goal: GoalType | None
    daily_movement: DailyMovement | None = None  # None: not answered yet
    safe_start: bool = False
    pregnancy_or_birth: bool = False
