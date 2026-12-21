Feature: An organization keeps a journal of who did what

  Background:
    Given Ana manages the organization "acme"
    And Bob is a member of "acme" who manages nothing

  Scenario: A marked event becomes one entry
    When the bus delivers "events.nakr.organization.member_invited" with id "e1" by Ana on "person/carla" in "acme"
    Then the journal of "acme" holds 1 entry
    And entry 1 is "organization.member_invited" by Ana on "person/carla"

  Scenario: The same event delivered twice makes one entry
    When the bus delivers "events.nakr.organization.member_invited" with id "e1" by Ana on "person/carla" in "acme"
    And the bus delivers "events.nakr.organization.member_invited" with id "e1" by Ana on "person/carla" in "acme"
    Then the journal of "acme" holds 1 entry

  Scenario: An event without the mark is left alone
    When the bus delivers an unmarked "events.nakr.notes.saved" with id "n1"
    Then the journal of "acme" holds 0 entries

  Scenario: A mark without an organization is refused for good
    When the bus delivers "events.nakr.organization.member_invited" with id "e2" by Ana on "person/carla" in ""
    Then the recorder refuses it for good

  Scenario: A detail carrying text is refused for good
    When the bus delivers "events.nakr.drive.shared" with id "e3" by Ana on "drive/x" in "acme" and a detail of 300 characters
    Then the recorder refuses it for good
    And the journal of "acme" holds 0 entries

  Scenario: An action is named from integration subjects too
    When the bus delivers "integration.organization.member_removed" with id "e4" by Ana on "person/carla" in "acme"
    Then entry 1 is "organization.member_removed" by Ana on "person/carla"

  Scenario: The chain verifies, and an entry edited behind the store's back is named
    Given the bus delivered 3 marked events in "acme"
    When Ana verifies the journal of "acme"
    Then the journal verifies
    When entry 2 of "acme" is edited in the database
    And Ana verifies the journal of "acme"
    Then the verification names entry 2

  Scenario: A manager reads the journal, and the read is journaled
    Given the bus delivered 3 marked events in "acme"
    When Ana reads the journal of "acme"
    Then the answer is 200 with 3 entries
    And the journal of "acme" holds 4 entries
    And entry 4 is "audit.read" by Ana on "organization/acme"

  Scenario: A member who manages nothing cannot read
    Given the bus delivered 3 marked events in "acme"
    When Bob reads the journal of "acme"
    Then the answer is 403
    And the journal of "acme" holds 3 entries

  Scenario: Organizations never see each other's entries
    Given the bus delivered 3 marked events in "acme"
    And Zoe manages the organization "globex"
    When Zoe reads the journal of "globex"
    Then the answer is 200 with 0 entries
