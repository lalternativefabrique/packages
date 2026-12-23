Feature: A highlight is one object, the same everywhere
  A person marks the passages that matter in what they read and finds them
  again. A highlight follows the container it is kept in and adds no
  permission of its own.

  Background:
    Given "alice" reads the note "kaiin:note/n1" which shows every highlight kept in it
    And "bob" reads the note "kaiin:note/n1"
    And "alice" and "bob" read the investigation "newsroom:investigation/i1" which shows only shared highlights

  Scenario: a passage of a PDF page is kept with its page and areas
    When "alice" highlights "la clause trois" on page 4 of "kaiin:resource/r1" in "green"
    Then the answer is 201
    And "alice" sees 1 highlight on "kaiin:resource/r1"
    And that highlight is on page 4 in "green"

  Scenario: a web page is the same page whatever its fragment and trackers
    When "alice" highlights "un passage" on "web:page/https://Example.org/a?utm_source=x#top"
    Then "alice" sees 1 highlight on "web:page/https://example.org/a#ailleurs"
    And the pages "alice" has highlighted are "web:page/https:%2F%2Fexample.org%2Fa"

  Scenario: what is not an address is refused
    When "alice" highlights "un passage" on "https://example.org/a"
    Then the answer is 422 "target"

  Scenario: a highlight kept nowhere is its author's alone
    When "alice" highlights "à moi" on "kaiin:resource/r1"
    Then "bob" sees 0 highlights on "kaiin:resource/r1"
    And the pages "bob" has highlighted are none

  Scenario: a note shows the highlights kept in it to whoever reads it
    When "alice" highlights "pour la note" on "kaiin:resource/r1" kept in "kaiin:note/n1"
    Then "bob" sees 1 highlight on "kaiin:resource/r1"
    And "bob" sees 1 passage in "kaiin:note/n1"
    And "carol" cannot list the passages in "kaiin:note/n1"

  Scenario: an investigation shows a member's highlight only once shared
    When "alice" highlights "piste" on "kaiin:resource/r1" kept in "newsroom:investigation/i1"
    Then "bob" sees 0 highlights on "kaiin:resource/r1"
    When "alice" shares that highlight in "newsroom:investigation/i1"
    Then "bob" sees 1 highlight on "kaiin:resource/r1"
    And "carol" sees 0 highlights on "kaiin:resource/r1"

  Scenario: an investigation keeps only passages of what it files
    Given the investigation "newsroom:investigation/i1" files "kaiin:resource/r1"
    When "alice" highlights "hors dossier" on "kaiin:resource/r2" kept in "newsroom:investigation/i1"
    Then the answer is 422 "held"
    When "alice" highlights "à part" on "kaiin:resource/r2"
    And "alice" tries to share that highlight in "newsroom:investigation/i1"
    Then the answer is 422 "held"
    When "alice" highlights "dans le dossier" on "kaiin:resource/r1" kept in "newsroom:investigation/i1"
    Then the answer is 201

  Scenario: nobody keeps a highlight in a container they do not read
    When "carol" highlights "intrus" on "kaiin:resource/r1" kept in "kaiin:note/n1"
    Then the answer is 422 "container"

  Scenario: only its author changes or erases a highlight
    Given "alice" highlights "pour la note" on "kaiin:resource/r1" kept in "kaiin:note/n1"
    When "bob" recolors that highlight "pink"
    Then the answer is 403
    When "bob" erases that highlight
    Then the answer is 403
    When "carol" erases that highlight
    Then the answer is 404
    When "alice" erases that highlight
    Then the answer is 204
    And "alice" sees 0 highlights on "kaiin:resource/r1"

  Scenario: an annotation holds at most 2000 characters
    Given "alice" highlights "à annoter" on "kaiin:resource/r1"
    When "alice" notes that highlight with 2000 characters
    Then the answer is 200
    When "alice" notes that highlight with 2001 characters
    Then the answer is 422 "note"

  Scenario: a tag finds its passages and follows a merge and a deletion
    Given "alice" highlights "à citer" on "kaiin:resource/r1" tagged "t-cite"
    And "alice" highlights "à vérifier" on "kaiin:resource/r2" tagged "t-check"
    Then "alice" finds 1 passage tagged "t-cite"
    When "alice" merges the tag "t-check" into "t-cite"
    Then "alice" finds 2 passages tagged "t-cite"
    And "alice" finds 0 passages tagged "t-check"
    When "alice" deletes the tag "t-cite"
    Then "alice" finds 0 passages tagged "t-cite"

  Scenario: a tag counts only its owner's passages
    Given "alice" highlights "à citer" on "kaiin:resource/r1" tagged "t-cite"
    And "alice" highlights "à relire" on "kaiin:resource/r2" tagged "t-cite"
    And "bob" highlights "à citer aussi" on "kaiin:resource/r1" tagged "t-cite"
    Then "alice" counts 2 passages on the tag "t-cite"
    And "bob" counts 1 passage on the tag "t-cite"
    And "carol" counts 0 passages on the tag "t-cite"

  Scenario: another person's tag event leaves my highlights as they are
    Given "alice" highlights "à citer" on "kaiin:resource/r1" tagged "t-cite"
    When "bob" deletes the tag "t-cite"
    Then "alice" finds 1 passage tagged "t-cite"

  Scenario: links hear what a highlight is about and where it is kept, never its words
    When "alice" highlights "pour la note" on "kaiin:resource/r1" kept in "kaiin:note/n1"
    And "alice" takes that highlight out of its container
    And "alice" erases that highlight
    Then the events are "highlight.made, highlight.unkept, highlight.erased" with the first made in "kaiin:note/n1"

  Scenario: the host's access service asks which highlights a person sees
    Given "alice" highlights "à moi" on "kaiin:resource/r1"
    Then "alice" sees that highlight through the access service
    And "bob" does not see that highlight through the access service

  Scenario: the audit journal hears only what is shared
    Given the investigation "newsroom:investigation/i1" belongs to the organization "org-1"
    And "alice" highlights "piste" on "kaiin:resource/r1" kept in "newsroom:investigation/i1"
    When "alice" takes that highlight out of its container
    And "alice" shares that highlight in "newsroom:investigation/i1"
    And "alice" takes that highlight out of its container
    And "alice" erases that highlight
    Then the events marked for audit are "highlight.kept, highlight.unkept"
    And each audited event names "org-1", "alice" and "newsroom:investigation/i1" without the passage or the page

  Scenario: erasing a shared highlight is audited
    Given the investigation "newsroom:investigation/i1" belongs to the organization "org-1"
    And "alice" highlights "piste" on "kaiin:resource/r1" kept in "newsroom:investigation/i1"
    And "alice" shares that highlight in "newsroom:investigation/i1"
    When "alice" erases that highlight
    Then the events marked for audit are "highlight.kept, highlight.erased"
    And each audited event names "org-1", "alice" and "newsroom:investigation/i1" without the passage or the page

  Scenario: a container outside any organization has no journal to hear it
    Given "alice" highlights "piste" on "kaiin:resource/r1" kept in "newsroom:investigation/i1"
    And "alice" shares that highlight in "newsroom:investigation/i1"
    When "alice" erases that highlight
    Then the events marked for audit are ""
