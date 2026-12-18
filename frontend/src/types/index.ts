// ─── Auth ─────────────────────────────────────────────────────────────────────

export type ModuleKey =
  | 'ingresso_merci' | 'packing' | 'monitor' | 'monitor_resumen' | 'buffer'
  | 'mappa' | 'tickets' | 'tickets_it' | 'tickets_admin' | 'impostazioni' | 'dashboards'
  | 'spma' | 'recepciones' | 'edi' | 'monitor_parate' | 'monitor_motivi' | 'webddt' | 'qualita' | 'spedizione_bucci' | 'fatturazione'
  | 'programma_produzione' | 'hr' | 'hr_salary' | 'hr_team' | 'ferrari_schede' | 'ferrari_supervisore' | 'photo_station';

export interface ModulePermission {
  module_key: ModuleKey;
  can_view:   boolean;
  can_manage: boolean;
}

export interface AuthUser {
  id:              number;
  username:        string;
  display_name:    string;
  role:            'guest' | 'operator' | 'it' | 'admin';
  permissions:     ModulePermission[];
  email:           string | null;
  phone:           string | null;
  department_id:   number | null;
  department_name: string | null;
  must_change_password: boolean;
}

// ─── Ingresso Merci ───────────────────────────────────────────────────────────

export interface IngressoMerci {
  id: number;
  materiale: string;
  mezzo: string;
  commessa: string | null;
  inseritoDa: string;
  orarioArrivo: string;
  timestampInserimento: string;
}

export interface IngressoMerciStorico {
  id: number;
  materiale: string;
  mezzo: string;
  commessa: string | null;
  inseritoDa: string;
  orarioArrivo: string;
  ricevutoDa: string;
  timestampRicezione: string;
}

// ─── Packing ─────────────────────────────────────────────────────────────────

export interface PackOperator {
  id: number;
  name: string;
}

export interface PackArticle {
  code: string;
  description: string | null;
}

export interface PackDispatch {
  id: number;
  type: string | null;
  destinationId: number | null;
  createdAt: string;
}

export interface PackDispatchDestination {
  id: number;
  name: string;
}

export interface PackContainer {
  id: number;
  name: string;
  code: string | null;
}

// ─── SPMA ─────────────────────────────────────────────────────────────────────

export type SpmaStatus = 'PENDING' | 'PICKED' | 'CONFIRMED' | 'SENT' | 'SKIPPED' | 'NA';

export interface SpmaCategory {
  id:         number;
  name:       string;
  sort_order: number;
}

export interface SpmaStation {
  id:                   number;
  line_id:              number;
  line_name:            string;
  component_category_id: number;
  category_name:        string;
  station_index:        number;
}

export interface SpmaModelReq {
  id:                   number;
  model_code:           string;
  component_category_id: number;
  category_name:        string;
  producer_name:        string | null;
}

export interface SpmaOverviewCell {
  component_category_id: number;
  status:       SpmaStatus;
  planned_ts:   string | null;
  current_fase: string | null;
}

export interface SpmaOverviewRow {
  commessa_id:   number;
  commessa_code: string;
  model_code:    string;
  line_id:       number;
  line_entry_ts: string | null;
  cells:         SpmaOverviewCell[];
}

export interface SpmaPlanItem {
  id:                   number;
  commessa_id:          number;
  commessa_code:        string;
  component_category_id: number;
  category_name:        string;
  status:               SpmaStatus;
  planned_ts:           string | null;
  confirmed_item_code:  string | null;
  picked_at:            string | null;
  confirmed_at:         string | null;
  sent_at:              string | null;
}

export interface SpmaLine {
  id: number;
  name: string;
}

export interface SpmaComponentCategory {
  id: number;
  name: string;
  sortOrder: number;
}

export interface SpmaCommessa {
  id: number;
  commessaNo: string;
  lineId: number | null;
  modelCode: string | null;
  lineEntryTs: string | null;
  createdAt: string;
}

export interface SpmaPlanItem {
  id: number;
  commessaId: number;
  categoryId: number;
  itemCode: string | null;
  status: SpmaStatus;
  confirmedAt: string | null;
  sentAt: string | null;
  updatedAt: string;
}

export interface SpmaCalendarDefault {
  id:          number;
  day_of_week: number;
  shift_start: string | null;
  shift_end:   string | null;
  is_working:  boolean;
}

export interface SpmaCalendarEntry {
  id:            number;
  line_id:       number;
  work_date:     string;
  start_time:    string;
  end_time:      string;
  auto_generated: boolean;
}

export interface SpmaFaseSequence {
  id:                     number;
  component_category_id:  number;
  order_index:            number;
  fase_name:              string;
  duration_minutes:       number;
}

export interface SpmaAlertConfig {
  warning_pct:  number;
  critical_pct: number;
  smtp_host:    string | null;
  smtp_port:    number | null;
  smtp_secure:  boolean | null;
  smtp_user:    string | null;
  smtp_from:    string | null;
  smtp_to:      string | null;
}

export interface SpmaDelayItem {
  commessa_code:     string;
  model_code:        string | null;
  category_id:       number;
  category_name:     string;
  planned_ts:        string;
  current_fase:      string | null;
  delay_pct:         number;
  delay_minutes:     number;
  remaining_minutes: number;
  severity:          'ok' | 'warning' | 'critical';
}

// ─── Monitor ──────────────────────────────────────────────────────────────────

export interface MonitorLinea {
  id: number;
  nome: string;
  fase: string;
  attivo: boolean;
  logo: string | null;
  created_at: string;
}

export interface MonitorCombo {
  id: number;
  linea_id: number;
  modello: string;
  componente: string;
}

export interface MonitorTurno {
  id: number;
  linea_id: number;
  data: string;
  numero: number;
  ora_inizio: string;
  ora_fine: string;
}

export interface MonitorSoglie {
  linea_id: number;
  soglia_giallo: number;
  soglia_rosso: number;
}

export interface MonitorResumen {
  id: number;
  nome: string;
  linea_count: number;
  created_at: string;
}

export interface MonitorResumenLinea {
  linea_id: number;
  nome: string;
  fase: string;
  attivo: boolean;
}

export interface MonitorResumenDettaglio {
  id: number;
  nome: string;
  created_at: string;
  linee: MonitorResumenLinea[];
}

export interface MonitorStato {
  linea: { id: number; nome: string; logo: string | null };
  turno_attivo: boolean;
  in_pausa?: boolean;
  qta_prodotta: number;
  qta_da_produrre: number;
  cycle_time_sec: number | null;
  ultimo_evento: string | null;
  elapsed_sec:         number | null;
  remaining_sec:       number | null;
  fermata_manuale:     boolean;
  fermata_elapsed_sec: number | null;
  linestop_sec: number;
  avanzamento_previsto: number;
  commesse: string[];
  soglie: { soglia_giallo: number; soglia_rosso: number };
}

// ─── Buffer ───────────────────────────────────────────────────────────────────

export interface BufferLinea {
  id: number;
  nome: string;
  fasi: string[];
  attivo: boolean;
  combos: { modello: string; componente: string }[];
  soglie: { soglia_verde: number; soglia_giallo: number };
}

export interface BufferStato {
  count: number;
  commesse: string[];
  colore: 'verde' | 'giallo' | 'rosso';
  soglie: { soglia_verde: number; soglia_giallo: number };
}

// ─── Production ───────────────────────────────────────────────────────────────

export interface ProdOrder {
  id: number;
  bcOrderNo: string;
  description: string | null;
  itemNo: string | null;
  quantity: number | null;
  dueDate: string | null;
  status: string | null;
  routingNo: string | null;
  presentNow: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── EDI ─────────────────────────────────────────────────────────────────────

export interface EdiClient {
  id:                         number;
  customer_account:           string;
  description:                string;
  edi_type:                   string;
  cdt_company_name:           string;
  cdt_vat:                    string;
  cdt_address_1:              string | null;
  cdt_address_2:              string | null;
  cdt_address_3:              string | null;
  cdt_address_4:              string | null;
  sdt_vat:       string;
  supplier_code: string;
  csg_establishment_code:     string;
  csg_company_name:           string;
  csg_address_1:              string | null;
  csg_address_2:              string | null;
  csg_address_3:              string | null;
  csg_address_4:              string | null;
  csg_supply_point:           string | null;
  output_folder:              string;
  auto_generate:              boolean;
  edi_params:                 Record<string, string>;
  created_at:                 string;
  updated_at:                 string;
}

export interface EdiShipment {
  shipment_id:      string;
  shipment_date:    string;
  shipment_time?:   string | null;
  customer_account: string;
  document_number:  string;
  document_date:    string;
  is_extra_cee:     boolean;
  line_count:       number;
  edi_type:         string;
  edi_status:       'sent' | 'error' | 'pending';
}

export interface EdiLine {
  article_code:    string;
  description:     string;
  quantity:        number;
  unit_of_measure: string;
  contract_number: string | null;
}

export interface EdiHistoryEntry {
  id:               number;
  shipment_id:      string;
  customer_account: string;
  edi_type:         string;
  filename:         string;
  generated_at:     string;
  status:           'sent' | 'error';
  error_message:    string | null;
  is_regeneration:  boolean;
}

export interface EdiIngressoRow {
  source_file:                string;
  num_programma:              string;
  data_documento:             string;
  mittente:                   string;
  fornitore:                  string;
  app_reference:              string;
  tipo_messaggio:             string;
  data_validita:              string;
  codice_stabilimento:        string;
  codice_articolo:            string;
  commessa:                   string;
  descrizione:                string;
  um:                         string;
  num_contratto:              string;
  pos_contratto:              string;
  frequenza_codice:           string;
  frequenza:                  string;
  tipo_documento:             string;
  ft3_testo:                  string;
  data_calcolo:               string;
  progressivo_programmato:    string;
  progressivo_ricevuto:       string;
  anticipo_ritardo:           string;
  pdn_num_rimesso:            string;
  pdn_data_rimesso:           string;
  pdn_qty_dichiarata:         string;
  pdn_qty_ricevuta:           string;
  pdn_data_ricevimento:       string;
  data_consegna:              string;
  quantita:                   string;
  tipo_schedulazione_codice:  string;
  tipo_schedulazione:         string;
}

export interface EdiIngressoScanResult {
  rows:            EdiIngressoRow[];
  files_processed: number;
  files_skipped:   number;
  errors:          { file: string; error: string }[];
}

export interface EdiOrdineFerrari {
  num_contratto: string;
  programmi:     number;
  righe:         number;
  file_mtime:    string | null;
  scanned_at:    string;
  has_commessa:  boolean;
  commessa:      string | null;
  is_forecast:   boolean;
}


// ─── Monitor Stop Events ──────────────────────────────────────────────────────

export interface StopCategory {
  id:     number;
  nome:   string;
  colore: string;
  ordine: number;
  attivo: boolean;
}

export interface StopReason {
  id:               number;
  category_id:      number | null;
  categoria_nome:   string | null;
  categoria_colore: string | null;
  descrizione:      string;
  ordine:           number;
  attivo?:          boolean;
}

export interface StopEvent {
  id:                  number;
  linea_id:            number;
  linea_nome?:         string;
  started_at:          string;
  ended_at:            string | null;
  source:              'auto' | 'manuale' | 'attesa';
  duration_sec:        number | null;
  reason_id:           number | null;
  reason_descrizione:  string | null;
  categoria_nome:      string | null;
  categoria_colore:    string | null;
  note:                string | null;
  operatore:           string | null;
  registrato_at:       string | null;
}

// ─── Recepciones DDT ─────────────────────────────────────────────────────────

export interface Recepcion {
  id_ddt:        number;
  pdf_path:      string;
  proveedor:     string | null;
  numero_ddt:    string | null;
  fecha_ddt:     string | null;
  destinatario:  string | null;
  confianza_ia:  'alta' | 'media' | 'baja' | null;
  estado:        'confirmado' | 'revision_manual';
  escaner_id:    string;
  creado_at:     string;
  confirmado_at: string | null;
}

// ─── Qualità ────────────────────────────────────────────────────────────────

export interface QualitaComponent {
  id:                 number;
  name:               string;
  code:               string | null;
  is_active:          boolean;
  sort_order:         number;
  created_by_name:    string | null;
  created_at:         string;
  warning?:           string;
}

export interface QualitaReport {
  id:                 number;
  component_id:       number;
  component_name?:    string;
  component_code?:    string | null;
  commessa:           string;
  drawing_path:       string;
  defect_type:        string | null;
  severity:           'bassa' | 'media' | 'alta' | null;
  note:               string | null;
  photo_path:          string | null;
  photo_name:          string | null;
  created_by_user_id: number | null;
  created_by_name:    string | null;
  created_at:         string;
}

export interface QualitaReportGroup {
  commessa:         string;
  component_id:     number;
  component_name:   string;
  component_code:   string | null;
  latest_at:        string;
  count:            number;
}

// ─── Programma Produzione ─────────────────────────────────────────────────────

export interface ProdArea {
  id:          number;
  code:        string;
  description: string;
}

export interface ProdSheetCaratteristica {
  valore:            string;
  daAltroComponente: boolean;
}

export interface ProdSheetCategoria {
  categoria:       string;
  caratteristiche: ProdSheetCaratteristica[];
}

export interface ProdSheetRow {
  fonte_ordine:      'confermato' | 'forecast';
  codice_articolo:   string;
  commessa:          string;
  descrizione:       string | null;
  ubicazione:        string | null;
  insertion_line_ts: string | null;
  insertion_schedulato: boolean;
  chiuso:            boolean;
  colore:            string | null;
  // Ultima fase registrata in WebThron (come in Avanzamento Prod), cercata per
  // commessa tra i componenti iKnow mappati alla categoria dell'articolo.
  ultima_fase:       string | null;
  categorie:         ProdSheetCategoria[];
}

export type ProdKeywordMode = 'simple' | 'proximity';

export interface ProdKeywordRule {
  id:                      number;
  prefisso_commessa:       string;
  categoria:               string;
  caratteristica_derivata: string;
  modo:                    ProdKeywordMode;
  parola_chiave:           string | null;
  parola_ancora:           string | null;
  parola_obiettivo:        string | null;
  distanza_max_caratteri:  number | null;
  obiettivo_da_colori:     boolean;
  note:                    string | null;
  active:                  boolean;
}

export interface ProdColorKeyword {
  id:       number;
  keyword:  string;
  color:    string;
  priority: number;
  active:   boolean;
}

export interface ProdColorSettings {
  searchStart: number;
  searchEnd:   number;
}

export interface ProdItemAttributeLabel {
  item_attribute_id: number;
  categoria_label:   string;
  active:            boolean;
  updated_at:        string;
}

export interface ProdCategoryOrder {
  categoria: string;
  ordine:    number | null;
}

export interface ProdArticleInfo {
  id:                      number;
  codice_articolo:         string;
  modello:                 string | null;
  categoria:               string | null;
  caratteristiche_manuali: string | null;
}

export interface ProdSyncLog {
  id:                  number;
  sync_type:           string;
  started_at:          string;
  finished_at:         string | null;
  rows_upserted:       number | null;
  rows_marked_absent:  number | null;
  status:              string;
  error_message:       string | null;
}

export interface ProdArticleAssignment {
  codice_articolo:  string;
  categoria:        string | null;
  area_id:          number | null;
  area_code:        string | null;
  area_description: string | null;
}

export interface ProdComponentConflictCandidate {
  codice_articolo: string;
  fonte_ordine:    'confermato' | 'forecast';
  fonte_recency:   string | null;
  descrizione:     string | null;
  descrizione_estesa: string | null;
  edi_source_file: string | null;
  edi_file_mtime:  string | null;
  is_winner:       boolean;
  stesso_giorno_altro_codice: boolean;
}

export interface ProdComponentConflict {
  categoria:  string;
  commessa:   string;
  candidates: ProdComponentConflictCandidate[];
  overridden: boolean;
}

// ─── HR ─────────────────────────────────────────────────────────────────────

export type HrEmployeeStatus = 'attivo' | 'aspettativa' | 'malattia' | 'maternita_paternita' | 'cessato';

export type HrEventType =
  | 'assunzione' | 'cambio_reparto' | 'cambio_mansione' | 'cambio_livello' | 'cambio_capo'
  | 'trasferimento' | 'promozione' | 'cessazione' | 'malattia' | 'maternita_paternita'
  | 'infortunio' | 'congedo' | 'rientro' | 'altro';

export interface HrDepartment {
  id:        number;
  name:      string;
  is_active: boolean;
}

export type HrPlant = HrDepartment;
export type HrContractCompany = HrDepartment;

export interface HrEmployeeTag {
  id:          number;
  name:        string;
  color:       string;
  description: string | null;
  sort_order:  number;
  is_active:   boolean;
}

// Coppia di co-responsabili: due persone che guidano insieme lo stesso team,
// mostrate una accanto all'altra nell'organigramma.
export interface HrCapoPair {
  id:                  number;
  employee_a_id:       number;
  employee_a_nome:     string;
  employee_b_id:       number;
  employee_b_nome:     string;
}

// Regola di avviso scadenze: contract_company_ids vuoto / in_prova NULL = "qualsiasi"
export interface HrDeadlineRule {
  id:                      number;
  label:                   string | null;
  contract_company_ids:    number[];
  contract_company_names:  string | null;
  in_prova:                boolean | null;
  giorni_avviso:           number;
  sort_order:              number;
  is_active:               boolean;
}

export interface HrDocument {
  id:               number;
  name:             string;
  description:      string | null;
  kind:             'modello' | 'consultazione';
  event_type:       HrEventType | 'aumento_retributivo' | null;
  file_name:        string | null;
  file_size:        number | null;
  has_file:         boolean;
  placeholders:     string[];
  sort_order:       number;
  is_active:        boolean;
  uploaded_by_name: string | null;
  uploaded_at:      string | null;
}

export interface HrDocumentPlaceholder {
  key:   string;
  label: string;
  group: 'anagrafica' | 'evento' | 'retribuzione';
}

export interface HrEmployee {
  id:                       number;
  matricola:                string | null;
  nome:                     string;
  cognome:                  string;
  sesso:                    string | null;
  data_nascita:             string | null;
  codice_fiscale:           string | null;
  nazionalita:              string | null;
  email:                    string | null;
  telefono:                 string | null;
  indirizzo:                string | null;
  citta:                    string | null;
  provincia:                string | null;
  cap:                      string | null;
  gruppo_orario:            string | null;
  nome_osti:                string | null;
  nome_teamsystem:          string | null;
  badge:                    string | null;
  transponder:              string | null;
  terminale:                string | null;
  qualifica:                string | null;
  indeterminato:            boolean | null;
  indeterminato_data:       string | null;
  part_time:                string | null;
  luogo_nascita:            string | null;
  domicilio_indirizzo:      string | null;
  domicilio_citta:          string | null;
  domicilio_provincia:      string | null;
  domicilio_cap:            string | null;
  titolo_studio:            string | null;
  stato_civile:             string | null;
  note_hr:                  string | null;
  tipo_nazionalita:         string | null;
  mansione:                 string | null;
  livello:                  string | null;
  categoria:                string | null;
  tipo_contratto:           string | null;
  funzione_aziendale:       string | null;
  reparto_id:               number | null;
  reparto_name:             string | null;
  plant_id:                 number | null;
  plant_ids:                number[];
  l68:                      boolean;
  plant_name:               string | null;
  contract_company_id:      number | null;
  contract_company_name:    string | null;
  capo_id:                  number | null;
  capo_nome:                string | null;
  manager_nome:             string | null;
  user_id:                  number | null;
  account_username:         string | null;
  data_assunzione:          string;
  data_inizio_contratto:    string;
  data_cessazione:          string | null;
  data_cessazione_bloccata: boolean;
  stato:                    HrEmployeeStatus;
  note:                     string | null;
  tag_id:                   number | null;
  tag_name:                 string | null;
  tag_color:                string | null;
  in_prova:                 boolean;
  import_warning:           string | null;
  anzianita_anni:           number;
  eta:                      number | null;
  n_riporti:                number;
  giorni_totale:            number;
  giorni_interinale:        number;
  giorni_str:               number;
  giorni_esterni:           number;
  photo_version:            number | null;
  created_at:               string;
  updated_at:               string;
}

export interface HrEmployeeContract {
  id:          number;
  employee_id: number;
  matricola:   string | null;
  qualifica:   string | null;
  tipo:        'STR' | 'INTERINALE' | 'ESTERNO' | null;   // null = contratti precedenti, tutti interinali
  data_inizio: string;
  data_fine:   string | null;
  modificato?: boolean;       // corretto a mano: import e sync non lo toccano
}

export interface HrEmployeeEvent {
  id:                 number;
  employee_id:        number;
  event_type:         HrEventType;
  event_date:         string;
  end_date:           string | null;
  from_value:         string | null;
  to_value:           string | null;
  note:               string | null;
  created_by_name:    string | null;
  created_at:         string;
}

export interface HrEmployeeSalary {
  id:                        number;
  employee_id:               number;
  data_decorrenza:           string;
  livello_retributivo:       string | null;
  retribuzione_annua_lorda:  number | null;
  note:                      string | null;
  created_at:                string;
}

export interface HrOrgNode {
  id:           number;
  nome:         string;
  cognome:      string;
  mansione:     string | null;
  funzione_aziendale: string | null;
  stato:        HrEmployeeStatus;
  capo_id:      number | null;
  n_riporti:    number;
  photo_version: number | null;
}

export interface HrAnalyticsSummary {
  total_attivi:          number;
  eta_media:             number | null;
  anzianita_media:       number | null;
  assunzioni_ultimo_anno: number;
  cessazioni_ultimo_anno: number;
  eventi_ultimo_anno:    Record<HrEventType, number>;
}

export interface HrAgeBucket {
  funzione_name: string;
  eta:          number;
  count:        number;
}

export interface HrDeptDistribution {
  funzione_name: string;
  count:        number;
}

export interface HrEvolutionPoint {
  month:               string; // YYYY-MM-01
  total_employees:     number;
  hires:               number;
  terminations:        number;
  avg_age:             number | null;
  avg_seniority_years: number | null;
}
