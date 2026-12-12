/** Aktueller Name eines Kommentar-Autors (Tabelle mit Alias c): Umbenennungen kommen über
 *  die Mitgliedschaften nach; der beim Schreiben gespeicherte Name ist nur noch der Rückfall. */
export const AUTHOR_NAME = `COALESCE(
  NULLIF((SELECT max(nm.name) FROM workspace_members nm WHERE nm.user_id = c.author_id), ''),
  NULLIF((SELECT max(np.name) FROM page_members np WHERE np.user_id = c.author_id), ''),
  c.author_name) AS author_name`;
