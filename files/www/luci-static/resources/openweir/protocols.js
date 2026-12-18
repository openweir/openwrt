// The node form: each protocol's fields as mihomo writes them, and the way between the form and a
// node's proxy document.
import { t } from './i18n.js';

export const fieldNames = {
	password: t('密码'), uuid: 'UUID', username: t('用户名'), psk: t('预共享密钥'),
	'auth-str': t('认证字符串'), key: t('密钥'), cipher: t('加密方式'), alterId: t('额外 ID'),
	flow: t('流控'), encryption: t('VLESS 加密'), network: t('传输方式'),
	'ws-opts.path': t('WebSocket 路径'), 'ws-opts.headers.Host': 'WebSocket Host',
	'ws-opts.v2ray-http-upgrade': 'HTTPUpgrade', 'ws-opts.max-early-data': t('早期数据上限'),
	'ws-opts.early-data-header-name': t('早期数据头'), 'grpc-opts.grpc-service-name': t('gRPC 服务名'),
	'h2-opts.path': t('HTTP/2 路径'), 'h2-opts.host': 'HTTP/2 Host',
	'http-opts.method': t('HTTP 方法'), 'http-opts.path': t('HTTP 路径'), 'http-opts.headers.Host': 'HTTP Host',
	'xhttp-opts.path': t('XHTTP 路径'), 'xhttp-opts.host': 'XHTTP Host', 'xhttp-opts.mode': t('XHTTP 模式'),
	tls: 'TLS', servername: 'SNI', sni: 'SNI', 'skip-cert-verify': t('跳过证书验证'),
	fingerprint: t('证书 SHA-256'), alpn: 'ALPN', 'client-fingerprint': t('TLS 指纹'),
	reality: 'Reality', 'reality-opts.public-key': t('Reality 公钥'),
	'reality-opts.short-id': 'Reality Short ID', 'ech-opts.enable': 'ECH',
	'ech-opts.config': t('ECH 配置'), 'shadow-tls': 'ShadowTLS',
	'shadow-tls-opts.password': t('ShadowTLS 密码'), 'shadow-tls-opts.version': t('ShadowTLS 版本'),
	udp: t('UDP 转发'), 'udp-over-tcp': 'UDP over TCP', 'udp-over-tcp-version': t('UDP over TCP 版本'),
	'packet-encoding': t('UDP 封装'), plugin: t('插件'), 'plugin-opts.mode': t('插件模式'),
	'plugin-opts.host': t('插件 Host'), 'plugin-opts.path': t('插件路径'), 'plugin-opts.tls': t('插件 TLS'),
	'plugin-opts.skip-cert-verify': t('插件跳过证书验证'), 'plugin-opts.mux': t('插件多路复用'),
	'plugin-opts.v2ray-http-upgrade': t('插件 HTTPUpgrade'), 'plugin-opts.password': t('插件密码'),
	'plugin-opts.version': t('ShadowTLS 版本'), 'plugin-opts.version-hint': t('Restls TLS 版本'),
	'plugin-opts.restls-script': t('Restls 脚本'), obfs: t('混淆'), 'obfs-param': t('混淆参数'),
	'obfs-password': t('混淆密码'), protocol: t('协议插件'), 'protocol-param': t('协议参数'),
	ports: t('端口跳跃'), 'hop-interval': t('跳跃间隔 秒'), up: t('上行带宽 Mbps'),
	down: t('下行带宽 Mbps'), token: t('令牌（TUIC v4）'), 'congestion-controller': t('拥塞控制'),
	'udp-relay-mode': t('UDP 中继模式'), 'reduce-rtt': '0-RTT', 'heartbeat-interval': t('心跳间隔 ms'),
	'disable-sni': t('不发送 SNI'), 'private-key': t('私钥'), 'public-key': t('公钥'),
	'pre-shared-key': t('预共享密钥'), ip: t('IPv4 地址'), ipv6: t('IPv6 地址'), 'ip-version': t('IP 版本'),
	reserved: 'Reserved', mtu: 'MTU', 'persistent-keepalive': t('保活间隔 秒'), dns: 'DNS',
	'remote-dns-resolve': t('经隧道解析 DNS'), amnezia: 'AmneziaWG',
	'idle-session-check-interval': t('空闲检查间隔 秒'), 'idle-session-timeout': t('空闲超时 秒'),
	'min-idle-session': t('最少空闲会话'), transport: t('传输方式'), 'port-range': t('端口范围'),
	multiplexing: t('多路复用'), 'handshake-mode': t('握手方式'), 'traffic-pattern': t('流量模式'),
	quic: 'QUIC', 'quic-congestion-control': t('QUIC 拥塞控制'),
	'insecure-concurrency': t('并发连接'), pin: t('证书 Pin'), morph: t('流量整形'),
	'tcp-prelude': t('TCP 前导'), 'udp-prelude': t('UDP 前导'), 'handshake-timeout': t('握手超时 ms'),
	'setup-timeout': t('建立超时 ms'), version: t('版本'), mode: t('模式'), userkey: t('用户密钥'),
	reuse: t('连接复用'), 'obfs-opts.mode': t('混淆'), 'obfs-opts.host': t('混淆 Host'),
	'private-key-passphrase': t('私钥口令'), 'host-key': t('主机公钥'), 'host-key-algorithms': t('主机密钥算法'),
	'zero-rtt': '0-RTT', 'udp-over-stream': 'UDP over stream', 'aead-method': t('AEAD 方式'),
	'padding-min': t('最小填充'), 'padding-max': t('最大填充'), 'table-type': t('表类型'),
	'http-mask': t('HTTP 伪装'), 'http-mask-mode': t('伪装模式'), 'http-mask-tls': t('伪装 TLS'),
	'http-mask-host': t('伪装 Host'), 'path-root': t('路径前缀'), multiplex: t('多路复用'), uri: 'URI',
	'max-connections': t('最大连接数'), 'ss-opts.enabled': t('Shadowsocks 加密'),
	'ss-opts.method': t('Shadowsocks 方式'), 'ss-opts.password': t('Shadowsocks 密码'),
	proto: t('传输协议'), ca: t('CA 证书'), cert: t('客户端证书'), 'tls-auth': t('tls-auth 密钥'),
	'key-direction': t('密钥方向'), 'tls-crypt': t('tls-crypt 密钥'), 'tls-crypt-v2': t('tls-crypt-v2 密钥'),
	'data-ciphers': t('数据加密方式'), auth: t('HMAC 摘要'), 'comp-lzo': t('LZO 压缩'),
	'auth-key': t('认证密钥'), hostname: t('设备名'), 'control-url': t('控制服务器'),
	'exit-node': t('出口节点'), 'accept-routes': t('接受子网路由'), ephemeral: t('临时设备'),
	'identity-secret': t('身份私钥'), planet: t('Planet 文件'), 'network-name': t('网络名'),
	'network-secret': t('网络密钥'), peers: t('对等节点'), ipv4: t('IPv4 地址'), dhcp: 'DHCP',
	'exit-nodes': t('出口节点'), 'enable-encryption': t('加密'), 'encryption-algorithm': t('加密算法'),
	forward: t('服务器指定目标'), ws: 'WebSocket', mux: t('多路复用'),
};

const fingerprints = ['', 'chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'random', 'randomized',
	'chrome120', 'firefox120', 'safari16'];
const congestion = ['bbr', 'cubic', 'new_reno', 'bbr_meta_v1', 'bbr_meta_v2'];
const required = true;
const unless = (key) => (values) => !String(values[key] ?? '').trim();

function tls(options = {}) {
	const on = (values) => !options.optional || values.tls === true;
	const plain = (values) => on(values) && values.reality !== true;
	const fields = [];
	if (options.optional) fields.push({ key: 'tls', kind: 'toggle', section: 'tls', initial: false });
	fields.push({ key: options.nameKey ?? 'sni', kind: 'text', section: 'tls', when: on });
	if (options.reality) {
		fields.push({ key: 'reality', kind: 'toggle', section: 'tls', initial: false, presence: 'reality-opts', when: on,
			implies: (values) => values.reality === true && !values['client-fingerprint'] ? { 'client-fingerprint': 'chrome' } : {} },
		{ key: 'reality-opts.public-key', kind: 'secret', section: 'tls', required, when: values => on(values) && values.reality === true },
		{ key: 'reality-opts.short-id', kind: 'text', section: 'tls', when: values => on(values) && values.reality === true });
	}
	if (options.skipVerify !== false) fields.push({ key: 'skip-cert-verify', kind: 'toggle', section: 'tls', initial: false, when: plain });
	if (options.pin !== false) fields.push({ key: 'fingerprint', kind: 'text', section: 'tls', when: plain });
	if (options.alpn !== false) fields.push({ key: 'alpn', kind: 'list', section: 'tls', when: plain });
	if (options.fingerprint !== false) {
		fields.push({ key: 'client-fingerprint', kind: 'choice', section: 'tls', options: fingerprints, when: on,
			required: values => values.reality === true });
	}
	if (options.ech !== false) {
		fields.push({ key: 'ech-opts.enable', kind: 'toggle', section: 'tls', initial: false, when: plain },
			{ key: 'ech-opts.config', kind: 'text', section: 'tls', when: values => plain(values) && values['ech-opts.enable'] === true });
	}
	return fields;
}

function transport(networks) {
	const is = (...names) => (values) => names.includes(String(values.network));
	return [
		{ key: 'network', kind: 'choice', section: 'transport', options: networks },
		{ key: 'ws-opts.path', kind: 'text', section: 'transport', when: is('ws') },
		{ key: 'ws-opts.headers.Host', kind: 'text', section: 'transport', when: is('ws') },
		{ key: 'ws-opts.v2ray-http-upgrade', kind: 'toggle', section: 'transport', initial: false, when: is('ws') },
		{ key: 'ws-opts.max-early-data', kind: 'number', section: 'advanced', when: is('ws') },
		{ key: 'ws-opts.early-data-header-name', kind: 'text', section: 'advanced', when: is('ws') },
		{ key: 'http-opts.method', kind: 'text', section: 'transport', when: is('http') },
		{ key: 'http-opts.path', kind: 'list', section: 'transport', when: is('http') },
		{ key: 'http-opts.headers.Host', kind: 'list', section: 'transport', when: is('http') },
		{ key: 'h2-opts.path', kind: 'text', section: 'transport', when: is('h2') },
		{ key: 'h2-opts.host', kind: 'list', section: 'transport', when: is('h2') },
		{ key: 'grpc-opts.grpc-service-name', kind: 'text', section: 'transport', when: is('grpc') },
		{ key: 'xhttp-opts.path', kind: 'text', section: 'transport', when: is('xhttp') },
		{ key: 'xhttp-opts.host', kind: 'text', section: 'transport', when: is('xhttp') },
		{ key: 'xhttp-opts.mode', kind: 'choice', section: 'transport', options: ['auto', 'packet-up', 'stream-up', 'stream-one'], when: is('xhttp') },
	];
}

function shadowTls() {
	const on = (values) => values['shadow-tls'] === true;
	return [
		{ key: 'shadow-tls', kind: 'toggle', section: 'transport', initial: false, presence: 'shadow-tls-opts' },
		{ key: 'shadow-tls-opts.password', kind: 'secret', section: 'transport', required, when: on },
		{ key: 'shadow-tls-opts.version', kind: 'choice', section: 'transport', options: ['3', '2', '1'], missing: '2', when: on },
	];
}

const udp = { key: 'udp', kind: 'toggle', section: 'advanced', initial: true };
const ipVersion = { key: 'ip-version', kind: 'choice', section: 'advanced', options: ['', 'ipv4', 'ipv6'], labels: {
	'': t('自动'), ipv4: 'IPv4', ipv6: 'IPv6',
	'ipv4-prefer': t('优先 IPv4'), 'ipv6-prefer': t('优先 IPv6'), dual: t('双栈') } };
const ssCiphers = [
	'aes-128-gcm', 'aes-192-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305', 'xchacha20-ietf-poly1305',
	'2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305',
	'chacha8-ietf-poly1305', 'xchacha8-ietf-poly1305', 'aes-128-ccm', 'aes-192-ccm', 'aes-256-ccm', 'aes-128-gcm-siv', 'aes-256-gcm-siv',
	'rabbit128-poly1305', 'aegis-128l', 'aegis-256', 'aez-384', 'deoxys-ii-256-128', 'lea-128-gcm', 'lea-192-gcm', 'lea-256-gcm',
	'ascon128', 'ascon128a', '2022-blake3-chacha8-poly1305', '2022-blake3-aes-128-ccm', '2022-blake3-aes-256-ccm',
	'aes-128-ctr', 'aes-192-ctr', 'aes-256-ctr', 'aes-128-cfb', 'aes-192-cfb', 'aes-256-cfb', 'rc4-md5', 'chacha20-ietf', 'xchacha20', 'chacha20',
	'none',
];
const plugin = (values, ...names) => names.includes(String(values.plugin));
const http1 = (values) => plugin(values, 'v2ray-plugin', 'gost-plugin');

const declared = [
	{ id: 'ss', label: 'Shadowsocks', fields: [
		{ key: 'cipher', kind: 'choice', section: 'auth', options: ssCiphers, initial: 'aes-256-gcm' },
		{ key: 'password', kind: 'secret', section: 'auth', required: values => values.cipher !== 'none' },
		{ key: 'plugin', kind: 'choice', section: 'transport', options: ['', 'obfs', 'v2ray-plugin', 'gost-plugin', 'shadow-tls', 'restls'] },
		{ key: 'plugin-opts.mode', kind: 'choice', section: 'transport', options: 'http', when: values => plugin(values, 'obfs') },
		{ key: 'plugin-opts.mode', kind: 'choice', section: 'transport', options: ['websocket'], when: http1 },
		{ key: 'plugin-opts.host', kind: 'text', section: 'transport', when: values => plugin(values, 'obfs', 'v2ray-plugin', 'gost-plugin'),
			required: values => plugin(values, 'obfs') },
		{ key: 'plugin-opts.host', kind: 'text', section: 'transport', required, when: values => plugin(values, 'shadow-tls', 'restls') },
		{ key: 'plugin-opts.path', kind: 'text', section: 'transport', when: http1 },
		{ key: 'plugin-opts.tls', kind: 'toggle', section: 'transport', initial: false, when: http1 },
		{ key: 'plugin-opts.skip-cert-verify', kind: 'toggle', section: 'transport', initial: false,
			when: values => http1(values) && values['plugin-opts.tls'] === true },
		{ key: 'plugin-opts.mux', kind: 'toggle', section: 'transport', initial: true, missing: true, when: http1 },
		{ key: 'plugin-opts.v2ray-http-upgrade', kind: 'toggle', section: 'transport', initial: false, when: values => plugin(values, 'v2ray-plugin') },
		{ key: 'plugin-opts.password', kind: 'secret', section: 'transport', required, when: values => plugin(values, 'shadow-tls', 'restls') },
		{ key: 'plugin-opts.version', kind: 'choice', section: 'transport', options: ['3', '2', '1'], missing: '2', when: values => plugin(values, 'shadow-tls') },
		{ key: 'plugin-opts.version-hint', kind: 'choice', section: 'transport', options: 'tls13', when: values => plugin(values, 'restls') },
		{ key: 'plugin-opts.restls-script', kind: 'text', section: 'transport', when: values => plugin(values, 'restls') },
		{ key: 'client-fingerprint', kind: 'choice', section: 'transport', options: fingerprints, when: values => plugin(values, 'shadow-tls', 'restls') },
		udp,
		{ key: 'udp-over-tcp', kind: 'toggle', section: 'advanced', initial: false },
		{ key: 'udp-over-tcp-version', kind: 'choice', section: 'advanced', options: '1', when: values => values['udp-over-tcp'] === true },
	] },
	{ id: 'ssr', label: 'ShadowsocksR', fields: [
		{ key: 'cipher', kind: 'choice', section: 'auth', initial: 'aes-256-cfb', options: ['aes-128-cfb', 'aes-192-cfb', 'aes-256-cfb',
			'aes-128-ctr', 'aes-192-ctr', 'aes-256-ctr', 'chacha20-ietf', 'chacha20', 'xchacha20', 'rc4-md5', 'none'] },
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'obfs', kind: 'choice', section: 'transport', options: ['plain', 'http_simple', 'http_post', 'random_head', 'tls1.2_ticket_auth', 'tls1.2_ticket_fastauth'] },
		{ key: 'obfs-param', kind: 'text', section: 'transport', when: values => values.obfs !== 'plain' },
		{ key: 'protocol', kind: 'choice', section: 'transport', options: ['origin', 'auth_sha1_v4', 'auth_aes128_md5', 'auth_aes128_sha1', 'auth_chain_a', 'auth_chain_b'] },
		{ key: 'protocol-param', kind: 'text', section: 'transport', when: values => values.protocol !== 'origin' },
		udp,
	] },
	{ id: 'vmess', label: 'VMess', fields: [
		{ key: 'uuid', kind: 'secret', section: 'auth', required },
		{ key: 'alterId', kind: 'number', section: 'auth', initial: '0' },
		{ key: 'cipher', kind: 'choice', section: 'auth', options: ['auto', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-cfb', 'none', 'zero'] },
		...transport(['tcp', 'ws', 'http', 'h2', 'grpc']),
		...shadowTls(),
		...tls({ optional: true, nameKey: 'servername' }),
		{ key: 'packet-encoding', kind: 'choice', section: 'advanced', options: ['', 'packetaddr', 'xudp'] },
		udp,
	] },
	{ id: 'vless', label: 'VLESS', fields: [
		{ key: 'uuid', kind: 'secret', section: 'auth', required },
		{ key: 'encryption', kind: 'text', section: 'auth' },
		{ key: 'flow', kind: 'choice', section: 'auth', options: '',
			when: values => values.network === 'tcp' || !!String(values.encryption ?? '').trim() && values.encryption !== 'none' },
		...transport(['tcp', 'ws', 'http', 'h2', 'grpc', 'xhttp']),
		...shadowTls(),
		...tls({ optional: true, nameKey: 'servername', reality: true }),
		{ key: 'packet-encoding', kind: 'choice', section: 'advanced', options: 'xudp' },
		udp,
	] },
	{ id: 'trojan', label: 'Trojan', fields: [
		{ key: 'password', kind: 'secret', section: 'auth', required },
		...transport(['tcp', 'ws', 'grpc']),
		...shadowTls(),
		...tls({ reality: true }),
		{ key: 'ss-opts.enabled', kind: 'toggle', section: 'advanced', initial: false },
		{ key: 'ss-opts.method', kind: 'choice', section: 'advanced', options: ['aes-128-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305'],
			when: values => values['ss-opts.enabled'] === true },
		{ key: 'ss-opts.password', kind: 'secret', section: 'advanced', required, when: values => values['ss-opts.enabled'] === true },
		udp,
	] },
	{ id: 'anytls', label: 'AnyTLS', fields: [
		{ key: 'password', kind: 'secret', section: 'auth', required },
		...shadowTls(),
		...tls({ reality: true }),
		{ key: 'idle-session-check-interval', kind: 'number', section: 'advanced', initial: '30' },
		{ key: 'idle-session-timeout', kind: 'number', section: 'advanced', initial: '30' },
		{ key: 'min-idle-session', kind: 'number', section: 'advanced', initial: '0' },
		udp,
	] },
	{ id: 'hysteria2', label: 'Hysteria2', fields: [
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'ports', kind: 'text', section: 'transport' },
		{ key: 'hop-interval', kind: 'number', section: 'transport', when: values => !!String(values.ports ?? '').trim() },
		{ key: 'obfs', kind: 'choice', section: 'transport', options: ['', 'salamander', 'gecko'] },
		{ key: 'obfs-password', kind: 'secret', section: 'transport', required, when: values => !!values.obfs },
		{ key: 'up', kind: 'number', section: 'transport' },
		{ key: 'down', kind: 'number', section: 'transport' },
		...tls({ fingerprint: false, ech: false }),
	] },
	{ id: 'hysteria', label: 'Hysteria', fields: [
		{ key: 'auth-str', kind: 'secret', section: 'auth' },
		{ key: 'protocol', kind: 'choice', section: 'transport', options: ['udp', 'wechat-video', 'faketcp'] },
		{ key: 'ports', kind: 'text', section: 'transport' },
		{ key: 'obfs', kind: 'text', section: 'transport' },
		{ key: 'up', kind: 'number', section: 'transport', initial: '30', required },
		{ key: 'down', kind: 'number', section: 'transport', initial: '200', required },
		...tls({ fingerprint: false, ech: false }),
	] },
	{ id: 'tuic', label: 'TUIC', fields: [
		{ key: 'uuid', kind: 'secret', section: 'auth', required: unless('token') },
		{ key: 'password', kind: 'secret', section: 'auth', required: unless('token') },
		{ key: 'token', kind: 'secret', section: 'auth' },
		{ key: 'congestion-controller', kind: 'choice', section: 'transport', options: congestion, missing: 'new_reno' },
		{ key: 'udp-relay-mode', kind: 'choice', section: 'transport', options: 'native' },
		{ key: 'reduce-rtt', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'udp-over-stream', kind: 'toggle', section: 'advanced', initial: false },
		{ key: 'heartbeat-interval', kind: 'number', section: 'advanced', initial: '10000' },
		...tls({ fingerprint: false, ech: false }),
		{ key: 'disable-sni', kind: 'toggle', section: 'tls', initial: false },
	] },
	{ id: 'wireguard', label: 'WireGuard', fields: [
		{ key: 'private-key', kind: 'secret', section: 'auth', required },
		{ key: 'public-key', kind: 'secret', section: 'auth', required },
		{ key: 'pre-shared-key', kind: 'secret', section: 'auth' },
		{ key: 'ip', kind: 'text', section: 'transport', required: unless('ipv6') },
		{ key: 'ipv6', kind: 'text', section: 'transport' },
		{ key: 'dns', kind: 'list', section: 'transport' },
		{ key: 'remote-dns-resolve', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'reserved', kind: 'text', section: 'advanced' },
		{ key: 'mtu', kind: 'number', section: 'advanced', initial: '1408' },
		{ key: 'persistent-keepalive', kind: 'number', section: 'advanced' },
		{ key: 'amnezia', kind: 'toggle', section: 'advanced', initial: false, presence: 'amnezia-wg-option' },
		...['jc', 'jmin', 'jmax', 's1', 's2', 'h1', 'h2', 'h3', 'h4'].map((name) => ({ key: `amnezia-wg-option.${name}`, kind: 'number',
			section: 'advanced', label: name[0].toUpperCase() + name.slice(1),
			when: values => values.amnezia === true })),
		udp,
	] },
	{ id: 'mieru', label: 'Mieru', fields: [
		{ key: 'username', kind: 'text', section: 'auth', required },
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'transport', kind: 'choice', section: 'transport', options: 'TCP' },
		{ key: 'port-range', kind: 'text', section: 'transport' },
		{ key: 'multiplexing', kind: 'choice', section: 'advanced', options: ['MULTIPLEXING_DEFAULT', 'MULTIPLEXING_OFF', 'MULTIPLEXING_LOW', 'MULTIPLEXING_MIDDLE', 'MULTIPLEXING_HIGH'] },
		{ key: 'handshake-mode', kind: 'choice', section: 'advanced', options: ['HANDSHAKE_DEFAULT', 'HANDSHAKE_STANDARD', 'HANDSHAKE_NO_WAIT'] },
		{ key: 'traffic-pattern', kind: 'text', section: 'advanced' },
		{ ...udp, initial: false },
	] },
	{ id: 'naive', label: 'Naive', fields: [
		{ key: 'username', kind: 'text', section: 'auth', required },
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'quic', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'quic-congestion-control', kind: 'choice', section: 'transport', options: ['bbr', 'bbr2', 'cubic', 'reno'], missing: 'cubic', when: values => values.quic === true },
		{ key: 'sni', kind: 'text', section: 'tls' },
		{ key: 'insecure-concurrency', kind: 'number', section: 'advanced' },
		{ key: 'udp-over-tcp', kind: 'toggle', section: 'advanced', label: t('UDP 转发（UDP over TCP）'), initial: false },
		{ key: 'udp-over-tcp-version', kind: 'choice', section: 'advanced', options: '1', missing: '2', when: values => values['udp-over-tcp'] === true },
	] },
	{ id: 'nowhere', label: 'Nowhere', fields: [
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'network', kind: 'choice', section: 'transport', options: 'tcp' },
		{ key: 'morph', kind: 'toggle', section: 'transport', initial: true, missing: true },
		{ key: 'tcp-prelude', kind: 'choice', section: 'transport', options: ['fade', 'full8', 'low7'], when: values => values.network !== 'udp' },
		{ key: 'udp-prelude', kind: 'choice', section: 'transport', options: ['fade', 'full8', 'low7'], when: values => values.network === 'udp' },
		{ key: 'sni', kind: 'text', section: 'tls' },
		{ key: 'pin', kind: 'text', section: 'tls' },
		{ key: 'handshake-timeout', kind: 'number', section: 'advanced' },
		{ key: 'setup-timeout', kind: 'number', section: 'advanced' },
		{ ...udp, missing: true },
	] },
	{ id: 'snell', label: 'Snell', fields: [
		{ key: 'psk', kind: 'secret', section: 'auth', required },
		{ key: 'version', kind: 'choice', section: 'auth', options: ['6', '5', '4', '3', '2', '1'], initial: '5', missing: '1' },
		{ key: 'mode', kind: 'choice', section: 'auth', options: ['default', 'unshaped', 'unsafe-raw'], when: values => values.version === '6' },
		{ key: 'userkey', kind: 'secret', section: 'auth', when: values => values.version === '6' },
		{ key: 'obfs-opts.mode', kind: 'choice', section: 'transport', options: ['', 'http', 'tls'], when: values => values.version !== '6' },
		{ key: 'obfs-opts.host', kind: 'text', section: 'transport', when: values => values.version !== '6' && !!values['obfs-opts.mode'] },
		{ key: 'reuse', kind: 'toggle', section: 'advanced', initial: false, when: values => Number(values.version) >= 4 },
		{ ...udp, when: values => Number(values.version) >= 3 },
	] },
	{ id: 'http', label: 'HTTP', fields: [
		{ key: 'username', kind: 'text', section: 'auth' },
		{ key: 'password', kind: 'secret', section: 'auth' },
		...tls({ optional: true, alpn: false, fingerprint: false, ech: false }),
	] },
	{ id: 'socks5', label: 'SOCKS5', fields: [
		{ key: 'username', kind: 'text', section: 'auth' },
		{ key: 'password', kind: 'secret', section: 'auth' },
		{ key: 'tls', kind: 'toggle', section: 'tls', initial: false },
		{ key: 'skip-cert-verify', kind: 'toggle', section: 'tls', initial: false, when: values => values.tls === true },
		{ key: 'fingerprint', kind: 'text', section: 'tls', when: values => values.tls === true },
		udp,
	] },
	{ id: 'ssh', label: 'SSH', fields: [
		{ key: 'username', kind: 'text', section: 'auth', required },
		{ key: 'password', kind: 'secret', section: 'auth', required: unless('private-key') },
		{ key: 'private-key', kind: 'multiline', section: 'auth' },
		{ key: 'private-key-passphrase', kind: 'secret', section: 'auth', when: values => !!String(values['private-key'] ?? '').trim() },
		{ key: 'host-key', kind: 'list', section: 'advanced' },
		{ key: 'host-key-algorithms', kind: 'list', section: 'advanced' },
	] },
	{ id: 'shadowquic', label: 'ShadowQUIC', fields: [
		{ key: 'username', kind: 'text', section: 'auth', required },
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'congestion-controller', kind: 'choice', section: 'transport', options: congestion, missing: 'new_reno' },
		{ key: 'zero-rtt', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'udp-over-stream', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'up', kind: 'number', section: 'transport' },
		{ key: 'down', kind: 'number', section: 'transport' },
		{ key: 'sni', kind: 'text', section: 'tls' },
		{ key: 'alpn', kind: 'list', section: 'tls' },
	] },
	{ id: 'sudoku', label: 'Sudoku', fields: [
		{ key: 'key', kind: 'secret', section: 'auth', required },
		{ key: 'aead-method', kind: 'choice', section: 'auth', options: ['chacha20-poly1305', 'aes-128-gcm', 'none'] },
		{ key: 'table-type', kind: 'choice', section: 'transport', options: ['prefer_ascii', 'prefer_entropy', 'up_ascii_down_entropy', 'up_entropy_down_ascii'], missing: 'prefer_entropy' },
		{ key: 'padding-min', kind: 'number', section: 'transport', initial: '10' },
		{ key: 'padding-max', kind: 'number', section: 'transport', initial: '30' },
		{ key: 'http-mask', kind: 'toggle', section: 'transport', initial: true, missing: true },
		{ key: 'http-mask-mode', kind: 'choice', section: 'transport', options: ['legacy', 'stream', 'poll', 'auto', 'ws'], when: values => values['http-mask'] === true },
		{ key: 'http-mask-tls', kind: 'toggle', section: 'transport', initial: false,
			when: values => values['http-mask'] === true && ['stream', 'poll', 'auto'].includes(String(values['http-mask-mode'])) },
		{ key: 'http-mask-host', kind: 'text', section: 'transport', when: values => values['http-mask'] === true },
		{ key: 'path-root', kind: 'text', section: 'transport', when: values => values['http-mask'] === true },
		{ key: 'multiplex', kind: 'choice', section: 'advanced', options: ['off', 'auto', 'on'] },
	] },
	{ id: 'masque', label: 'MASQUE', fields: [
		{ key: 'private-key', kind: 'secret', section: 'auth', required },
		{ key: 'public-key', kind: 'secret', section: 'auth', required },
		{ key: 'ip', kind: 'text', section: 'transport' },
		{ key: 'ipv6', kind: 'text', section: 'transport' },
		{ key: 'uri', kind: 'text', section: 'transport' },
		{ key: 'network', kind: 'choice', section: 'transport', options: ['', 'h2', 'h3-l4proxy'],
			labels: { '': 'HTTP/3', h2: 'HTTP/2', 'h3-l4proxy': t('HTTP/3 四层代理') } },
		{ key: 'congestion-controller', kind: 'choice', section: 'transport', options: congestion, missing: 'new_reno', when: values => values.network !== 'h2' },
		{ key: 'sni', kind: 'text', section: 'tls' },
		{ key: 'skip-cert-verify', kind: 'toggle', section: 'tls', initial: false },
		{ key: 'mtu', kind: 'number', section: 'advanced', initial: '1280' },
		udp,
	] },
	{ id: 'trusttunnel', label: 'TrustTunnel', fields: [
		{ key: 'username', kind: 'text', section: 'auth', required },
		{ key: 'password', kind: 'secret', section: 'auth', required },
		{ key: 'quic', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'congestion-controller', kind: 'choice', section: 'transport', options: congestion, missing: 'new_reno', when: values => values.quic === true },
		...tls(),
		{ key: 'max-connections', kind: 'number', section: 'advanced' },
		udp,
	] },
	{ id: 'openvpn', label: 'OpenVPN', fields: [
		{ key: 'username', kind: 'text', section: 'auth' },
		{ key: 'password', kind: 'secret', section: 'auth' },
		{ key: 'ca', kind: 'multiline', section: 'auth', required },
		{ key: 'cert', kind: 'multiline', section: 'auth' },
		{ key: 'key', kind: 'multiline', section: 'auth', label: t('客户端私钥'), when: values => !!String(values.cert ?? '').trim() },
		{ key: 'proto', kind: 'choice', section: 'transport', options: 'udp' },
		{ key: 'tls-auth', kind: 'multiline', section: 'tls' },
		{ key: 'key-direction', kind: 'choice', section: 'tls', options: ['', '0', '1'], when: values => !!String(values['tls-auth'] ?? '').trim() },
		{ key: 'tls-crypt', kind: 'multiline', section: 'tls' },
		{ key: 'tls-crypt-v2', kind: 'multiline', section: 'tls' },
		{ key: 'cipher', kind: 'text', section: 'advanced' },
		{ key: 'data-ciphers', kind: 'list', section: 'advanced' },
		{ key: 'auth', kind: 'text', section: 'advanced' },
		{ key: 'comp-lzo', kind: 'choice', section: 'advanced', options: ['', 'yes', 'no'],
			labels: { yes: t('开启'), no: t('关闭') } },
		{ key: 'mtu', kind: 'number', section: 'advanced' },
		{ key: 'dns', kind: 'list', section: 'advanced' },
	] },
	{ id: 'tailscale', label: 'Tailscale', address: false, fields: [
		{ key: 'auth-key', kind: 'secret', section: 'auth', required },
		{ key: 'hostname', kind: 'text', section: 'auth' },
		{ key: 'control-url', kind: 'text', section: 'transport' },
		{ key: 'exit-node', kind: 'text', section: 'transport' },
		{ key: 'accept-routes', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'ephemeral', kind: 'toggle', section: 'advanced', initial: false },
		udp,
	] },
	{ id: 'zerotier', label: 'ZeroTier', address: false, fields: [
		{ key: 'network', kind: 'text', section: 'auth', label: t('网络 ID'), required },
		{ key: 'identity-secret', kind: 'secret', section: 'auth' },
		{ key: 'planet', kind: 'text', section: 'transport' },
		{ key: 'dns', kind: 'list', section: 'transport' },
		{ key: 'mtu', kind: 'number', section: 'advanced' },
		udp,
	] },
	{ id: 'easytier', label: 'EasyTier', address: false, fields: [
		{ key: 'network-name', kind: 'text', section: 'auth', required },
		{ key: 'network-secret', kind: 'secret', section: 'auth' },
		{ key: 'peers', kind: 'list', section: 'transport', required },
		{ key: 'dhcp', kind: 'toggle', section: 'transport', initial: true, missing: true },
		{ key: 'ipv4', kind: 'text', section: 'transport', required: values => values.dhcp !== true, when: values => values.dhcp !== true },
		{ key: 'hostname', kind: 'text', section: 'transport' },
		{ key: 'exit-nodes', kind: 'list', section: 'transport' },
		{ key: 'enable-encryption', kind: 'toggle', section: 'advanced', initial: true, missing: true },
		{ key: 'encryption-algorithm', kind: 'text', section: 'advanced', when: values => values['enable-encryption'] === true },
		{ key: 'mtu', kind: 'number', section: 'advanced' },
		udp,
	] },
	{ id: 'gost-relay', label: 'GOST Relay', fields: [
		{ key: 'username', kind: 'text', section: 'auth' },
		{ key: 'password', kind: 'secret', section: 'auth' },
		{ key: 'forward', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'ws', kind: 'toggle', section: 'transport', initial: false },
		{ key: 'ws-opts.path', kind: 'text', section: 'transport', when: values => values.ws === true },
		{ key: 'ws-opts.headers.Host', kind: 'text', section: 'transport', when: values => values.ws === true },
		{ key: 'mux', kind: 'toggle', section: 'transport', initial: false },
		...tls({ optional: true, alpn: false, pin: false, ech: false }),
		udp,
	] },
];
export const protocols = declared.map(protocol => protocol.address === false ? protocol : { ...protocol, fields: [...protocol.fields, ipVersion] });

export const protocolOf = (id) => protocols.find(protocol => protocol.id === id) ?? (id ? { id, label: id, fields: [] } : protocols[0]);
export const visibleFields = (protocol, values) => protocol.fields.filter(field => !field.when || field.when(values));
export const isRequired = (field, values) => typeof field.required === 'function' ? field.required(values) : !!field.required;
export function initialValues(protocol) {
	const values = {};
	for (const field of protocol.fields) {
		if (field.key in values) continue;
		values[field.key] = field.initial ?? (field.kind === 'toggle' ? false : field.kind === 'choice' ? field.options?.[0] ?? '' : '');
	}
	return values;
}

export const knownProtocol = (id) => protocols.some(protocol => protocol.id === id);
export const protocolText = (settings) => `${protocolOf(settings.protocol).label}${settings.values.reality === true ? ' Reality' : ''}`;
export const protocolLabel = (id) => knownProtocol(id) ? protocolOf(id).label : id;

const objectAt = (proxy, path, create) => {
	let target = proxy;
	for (const part of path) {
		if (target && create && (target[part] === null || typeof target[part] !== 'object')) target[part] = {};
		target = target?.[part];
	}
	return target;
};
function put(proxy, key, value) {
	const path = key.split('.');
	const last = path.pop();
	objectAt(proxy, path, true)[last] = value;
}
function drop(proxy, key) {
	const path = key.split('.');
	const last = path.pop();
	delete objectAt(proxy, path, false)?.[last];
	while (path.length) {
		const parent = objectAt(proxy, path, false);
		if (!parent || Object.keys(parent).length) return;
		delete objectAt(proxy, path.slice(0, -1), false)?.[path[path.length - 1]];
		path.pop();
	}
}
const stored = (field, value) =>
	field.kind === 'number' ? Number(value) : field.kind === 'list' ? String(value).split(',').map(item => item.trim()).filter(Boolean) : value;

export function documentOf(settings) {
	const protocol = protocolOf(settings.protocol);
	const saved = settings.saved?.document.type === settings.protocol ? settings.saved : undefined;
	const proxy = saved ? JSON.parse(JSON.stringify(saved.document)) : {};
	const name = settings.name.trim();
	if (!saved || name !== String(saved.document.name ?? '').trim()) proxy.name = name;
	proxy.type = settings.protocol;
	if (protocol.address !== false) {
		if (!saved || settings.server !== saved.server) proxy.server = settings.server.trim();
		if (!saved || settings.port !== saved.port) proxy.port = Number(settings.port);
	}
	const before = saved ? visibleFields(protocol, saved.values) : [];
	const shown = visibleFields(protocol, settings.values);
	for (const field of protocol.fields) {
		const value = settings.values[field.key];
		const was = before.includes(field);
		if (field.presence) {
			if (saved && value === saved.values[field.key]) continue;
			if (value === true) put(proxy, field.presence, objectAt(proxy, field.presence.split('.'), false) ?? {});
			else drop(proxy, field.presence);
		} else if (!shown.includes(field)) {
			if (was && !shown.some(other => other.key === field.key)) drop(proxy, field.key);
		} else if (saved && was && value === saved.values[field.key]) continue;
		else if (value === undefined || value === '') drop(proxy, field.key);
		else put(proxy, field.key, stored(field, value));
	}
	return JSON.stringify(proxy);
}

export function settled(protocol, before, after) {
	const was = before ? visibleFields(protocol, before) : [];
	const values = { ...after };
	for (const field of visibleFields(protocol, after)) {
		if (was.includes(field) || field.kind !== 'choice' || !field.options) continue;
		const value = values[field.key];
		if (typeof value !== 'string' || !field.options.includes(value)) values[field.key] = field.initial ?? field.missing ?? field.options[0];
	}
	return values;
}

const absent = (field) => field.missing
	?? (field.kind === 'toggle' ? false : field.kind === 'choice' && !field.options?.includes('') ? field.options?.[0] ?? '' : '');

export function settingsFromDocument(text) {
	const document = JSON.parse(text);
	const protocol = protocolOf(String(document.type ?? ''));
	const at = (path) => objectAt(document, path.split('.'), false);
	const values = {};
	for (const field of protocol.fields) {
		if (field.key in values) continue;
		if (field.presence) { values[field.key] = at(field.presence) !== undefined; continue; }
		const value = at(field.key);
		values[field.key] = value === undefined || value === null ? absent(field)
			: field.kind === 'toggle' ? value === true : Array.isArray(value) ? value.join(', ') : String(value);
	}
	const server = String(document.server ?? '');
	const port = document.port === undefined ? '' : String(document.port);
	return { name: String(document.name ?? ''), protocol: protocol.id, server, port, values, saved: { document, server, port, values } };
}
