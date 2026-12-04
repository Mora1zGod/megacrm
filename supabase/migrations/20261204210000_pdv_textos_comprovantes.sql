-- =============================================================================
-- PDV: textos novos dos comprovantes + comanda de alimentação (04/12/2026, textos do Gabriel — sujeitos à validação jurídica)
-- * pdv_settings.terms_food (comanda de retirada no quiosque) e pdv_settings_save passa a gravar.
-- * Troca os textos que ainda estão IGUAIS ao padrão antigo (texto editado pela equipe fica como está).
-- * Rodapé "Regimento Interno: www.amaipark.com / Guarde este comprovante." fica no código (receipts.ts, TERMS_FOOTER).
-- Idempotente.
-- =============================================================================
SET search_path TO whatsapp_hub;

ALTER TABLE whatsapp_hub.pdv_settings ADD COLUMN IF NOT EXISTS terms_food text;

CREATE OR REPLACE FUNCTION pg_temp._patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p_fn::regprocedure) INTO d;
  IF position(p_new in d) > 0 THEN RETURN; END IF;
  IF position(p_old in d) = 0 THEN RAISE EXCEPTION 'pdv textos: trecho não encontrado em % → %', p_fn, left(p_old, 90); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

SELECT pg_temp._patch('whatsapp_hub.pdv_settings_save(jsonb)',
$old$    terms_card    = CASE WHEN p ? 'terms_card'    THEN nullif(btrim(p->>'terms_card'), '')    ELSE terms_card END,$old$,
$new$    terms_card    = CASE WHEN p ? 'terms_card'    THEN nullif(btrim(p->>'terms_card'), '')    ELSE terms_card END,
    terms_food    = CASE WHEN p ? 'terms_food'    THEN nullif(btrim(p->>'terms_food'), '')    ELSE terms_food END,$new$);

UPDATE whatsapp_hub.pdv_settings SET terms_sale = 'Documento não fiscal. Confira os produtos e valores. Guarde este comprovante. Trocas e cancelamentos conforme legislação vigente.' WHERE terms_sale IS NULL OR terms_sale = 'Documento sem valor fiscal. Comprovante de pagamento da operação realizada neste caixa. Confira o troco e os produtos antes de sair do caixa. Guarde este comprovante: ele é necessário para qualquer solicitação de troca, cancelamento ou reembolso, que segue o Regimento Interno e o Código de Defesa do Consumidor.';
UPDATE whatsapp_hub.pdv_settings SET terms_dayuse = 'Válido somente na data indicada e para uma entrada. QR Code de uso único. Respeite as normas de segurança e o Regimento Interno. Atrações sujeitas à suspensão por razões técnicas, climáticas ou de segurança.' WHERE terms_dayuse IS NULL OR terms_dayuse = 'Ingresso válido somente na data impressa e para UMA entrada: após a leitura na catraca o QR Code perde a validade. O ingresso é ao portador: guarde-o como dinheiro; o parque não emite outro em caso de perda, extravio ou cópia já utilizada. A entrada implica o conhecimento e a aceitação do Regimento Interno (disponível na bilheteria e no site), inclusive regras de segurança, idade, altura e uso das atrações. Menores de 18 anos somente acompanhados do responsável legal. Remarcação, cancelamento e reembolso conforme o Regimento Interno e o Código de Defesa do Consumidor.';
UPDATE whatsapp_hub.pdv_settings SET terms_parking = 'Válido para uma única saída. Respeite a sinalização. Mantenha o veículo trancado. Comunique imediatamente qualquer ocorrência à administração.' WHERE terms_parking IS NULL OR terms_parking = 'Ticket válido somente na data impressa e para UMA liberação: após a leitura o QR Code perde a validade. Apresente este ticket na saída. Não deixe objetos de valor à vista no veículo. Respeite a sinalização e o limite de velocidade. Ocorrências devem ser comunicadas à administração antes de deixar o estacionamento.';
UPDATE whatsapp_hub.pdv_settings SET terms_card = 'Cartão de consumo ao portador. Confira o saldo. Em caso de perda ou furto, solicite imediatamente o bloqueio. Restituição de saldo conforme Regimento Interno e legislação vigente.' WHERE terms_card IS NULL OR terms_card = 'O cartão do parque é ao portador: quem estiver com ele pode usar o saldo. Em caso de perda ou roubo, comunique a bilheteria com este comprovante para bloqueio do saldo restante. O saldo vale para consumo nos pontos de venda do parque. Devolução de saldo não utilizado conforme o Regimento Interno e o Código de Defesa do Consumidor, mediante este comprovante.';
UPDATE whatsapp_hub.pdv_settings SET terms_food = 'Válida para uma única retirada. Confira os produtos no recebimento. Informe alergias ou restrições alimentares antes do preparo.' WHERE terms_food IS NULL;
