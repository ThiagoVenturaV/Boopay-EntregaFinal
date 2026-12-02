import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanVoiceTranscript,
  isLikelySpeakerEcho,
  normalizeForComparison,
} from '../web/app/demo/hands-free-voice.ts';

describe('demo live voice helpers (Precinho parity)', () => {
  it('corrige STT de Pix sem alterar o restante', () => {
    assert.equal(cleanVoiceTranscript('quero pagar no pics'), 'quero pagar no pix');
    assert.equal(cleanVoiceTranscript('pagamento com pique'), 'pagamento com pix');
    assert.equal(cleanVoiceTranscript('via pick'), 'via pix');
    assert.equal(cleanVoiceTranscript('mochila impermeável'), 'mochila impermeável');
  });

  it('normaliza texto para comparação de eco', () => {
    assert.equal(normalizeForComparison('Olá, Boopay!'), 'ola boopay');
  });

  it('trata eco do TTS e permite barge-in em comandos curtos', () => {
    const spoken = normalizeForComparison(
      'Encontrei tres opcoes no catalogo para voce. Qual delas prefere adicionar ao carrinho?'
    );
    assert.equal(
      isLikelySpeakerEcho('encontrei tres opcoes', spoken, Date.now() - 2000),
      true
    );
    assert.equal(isLikelySpeakerEcho('parar', spoken, Date.now() - 2000), false);
    assert.equal(isLikelySpeakerEcho('quero comprar', spoken, Date.now() - 2000), false);
  });
});
