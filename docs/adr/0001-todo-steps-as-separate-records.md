# Todo Steps as Separate Records

Represent each todo step as a distinct record linked to exactly one todo, rather than embedding steps inside a todo record. Store completion as a boolean and user-defined order as an integer position. This preserves the explicit 1:N relationship for the future Supabase model; deleting a todo removes its steps. Supabase implementation is out of scope.
