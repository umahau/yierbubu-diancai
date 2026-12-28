import { sha256Hex } from '../crypto.mjs';
import { wecom } from './wecom.mjs';
import { decryptConfig, encryptConfig } from '../auth.mjs';
import { requireValue, textValue } from '../common.mjs';
import { deliveryStates, claimDelivery, updateDelivery } from '../repository.mjs';

// 新渠道只需实现 fields、validate、send 并在此注册；订单与后台均读取同一份定义。
export const providers = new Map([[wecom.type, wecom]]);
export const providerDefinitions = () => [...providers.values()].map(({ send, validate, formatVersion, ...definition }) => definition);
export const initialSettings = { revision: 0, channels: [] };

export async function effectiveChannels(settings, env) {
  if (settings.revision > 0 || !env.WECOM_WEBHOOK_URL) return settings.channels;
  return [{ id: 'environment-wecom', type: wecom.type, name: '厨房接单群', enabled: true,
    encryptedConfig: await encryptConfig({ webhook: env.WECOM_WEBHOOK_URL, sendImage: true }, env) }];
}

export async function publicChannels(channels, env) {
  return Promise.all(channels.map(async ({ encryptedConfig, ...channel }) => {
    const provider = providers.get(channel.type);
    const config = await decryptConfig(encryptedConfig, env);
    const visible = {};
    for (const field of provider.fields) {
      // 老配置未保存新字段时使用渠道默认值，后台展示与实际发送保持一致。
      visible[field.key] = field.kind === 'secret' ? '' : config[field.key] ?? field.default;
      if (field.kind === 'secret') visible[`${field.key}Configured`] = Boolean(config[field.key]);
    }
    return { ...channel, config: visible };
  }));
}

export async function validateSettings(body, currentChannels, env) {
  requireValue(Number.isSafeInteger(body.revision) && body.revision >= 0, '推送配置版本无效');
  requireValue(Array.isArray(body.channels) && body.channels.length <= 5, '最多配置5个推送渠道');
  const ids = new Set();
  const channels = await Promise.all(body.channels.map(async channel => {
    requireValue(typeof channel.id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(channel.id) && !ids.has(channel.id), '渠道编号无效或重复');
    ids.add(channel.id);
    const provider = providers.get(channel.type);
    requireValue(provider, '暂不支持这个推送渠道');
    requireValue(typeof channel.enabled === 'boolean', '渠道启用状态无效');
    const previous = currentChannels.find(item => item.id === channel.id && item.type === channel.type);
    const previousConfig = previous ? await decryptConfig(previous.encryptedConfig, env) : {};
    const config = {};
    for (const field of provider.fields) {
      const value = channel.config?.[field.key];
      config[field.key] = field.kind === 'secret' && !value ? previousConfig[field.key] : value ?? field.default;
    }
    return {
      id: channel.id, type: channel.type, name: textValue(channel.name, '渠道名称', 30, true),
      enabled: channel.enabled, encryptedConfig: await encryptConfig(provider.validate(config), env)
    };
  }));
  return { revision: body.revision, channels };
}

export async function sendNotifications(db, order, channels, env, fetchImpl = fetch) {
  const states = await deliveryStates(db, order);
  await Promise.all(states.map(async state => {
    if (state.status === 'sent') return;
    // 150秒内的发送尝试视为仍在运行，避免双击重试造成重复推送。
    if (state.status === 'sending' && Date.now() - state.startedAt < 150000) return;
    const channel = channels.find(channel => channel.id === state.id && channel.type === state.type && channel.enabled);
    const delivery = { status: 'sending', attempt: state.attempt + 1, startedAt: Date.now(), sentParts: state.sentParts || 0 };
    // 并发重试会争用同一尝试编号，只有成功写入 D1 的请求才实际推送。
    if (!(await claimDelivery(db, order.id, state.id, delivery))) return;
    try {
      requireValue(channel, '原推送渠道已关闭或删除，请恢复配置后重试');
      const config = await decryptConfig(channel.encryptedConfig, env);
      // 目标凭据发生变更时，从头向新的目标发送完整订单。
      const provider = providers.get(channel.type);
      const destination = await sha256Hex(provider.formatVersion
        ? JSON.stringify({ config, formatVersion: provider.formatVersion }) : JSON.stringify(config));
      delivery.destination = destination;
      if (state.destination !== destination) delivery.sentParts = 0;
      await provider.send({
        order, config, fetchImpl, delivery,
        progress: async sentParts => { delivery.sentParts = sentParts; await updateDelivery(db, order.id, state.id, delivery); }
      });
      delivery.status = 'sent';
      delivery.finishedAt = Date.now();
    } catch (error) {
      delivery.status = 'failed';
      delivery.finishedAt = Date.now();
      // 网络错误中可能包含完整URL，不把原始异常写回页面或订单记录。
      delivery.error = error.message?.startsWith('企业微信') || error.status ? error.message : '发送失败或超时，请检查配置后重试；超时的消息可能已经送达';
    }
    await updateDelivery(db, order.id, state.id, delivery);
  }));
  return deliveryStates(db, order);
}
