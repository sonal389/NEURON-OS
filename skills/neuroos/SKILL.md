---
name: neuroos
description: Add to and look up things in the user's NeuroOS second brain. Use when the user says "add this to my brain", "save this in Health", "make a domain, dot or project", "connect A to B", or asks what is in their brain. Needs the NeuroOS MCP connection.
---

# NeuroOS

NeuroOS is the user's second brain: a map with **domains** (big topics, such as Health or Work) that hold **dots** (notes, ideas, tasks, people, projects). Dots can be connected to each other.

## Choosing the tool

| The user says | Use |
| --- | --- |
| "Add this to Health", "save this", "remember this in my brain" | `add_dots` |
| "Make a domain called Space" | `add_domain` |
| "Make a project for my thesis", or anything with a goal and steps | `add_project` |
| "Connect A to B" | `connect` |
| "Rename A", "add this to the note of A" | `update_dot` |
| "What do I have about sleep?" | `find_dots`, then `read_dot` |
| "What is in my brain?" | `get_brain` |

## Adding dots

1. If the user named a domain, use it. If not, call `get_brain` and pick the domain that fits best. Make a new domain only when none fits.
2. Make one dot for each separate idea. A long text with four ideas becomes four dots.
3. Give each dot a title of 2 to 6 words that still makes sense in a month. "Sleep before midnight" is good; "Note 1" is not.
4. Put the details in `note`: facts, numbers, links and the reason it matters. Keep the user's own wording where you can.
5. Set `kind` when it is clear: `task`, `idea`, `goal`, `person`, `event`, `document`, `concept`. Otherwise leave it out.
6. Use `connect_to` for dots that clearly belong together. Two good connections are better than ten weak ones.

## Making a project

Use `add_project` with a short name, a `goal` that says what finished looks like, and 3 to 8 `tasks`. Start each task with a verb, such as "Book the hall". Ask for the goal only when you cannot tell what it is.

## Afterwards

Say in one sentence what was added and where, using the titles from the result. If the result says a name was not found, tell the user and offer the closest title.

## Limits

- Nothing can be deleted through this connection. The user deletes in NeuroOS.
- The contents of the user's files are not shared, only the file names.
- Never save passwords, keys or card numbers in a dot.
- If the tools are missing or do not answer, NeuroOS or its tunnel is closed. Ask the user to open NeuroOS, and do not pretend that something was saved.
