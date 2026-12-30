<?php
declare(strict_types=1);
namespace Notentica;

final class Problem extends \RuntimeException {
    public function __construct(string $message, public readonly int $status = 400, public readonly string $reason = '') { parent::__construct($message); }
}
final class Runtime {
    public const VERSION = '0.8.0-dev';
    public readonly string $data;
    public function __construct(?string $data = null) {
        if (PHP_VERSION_ID < 80400) throw new Problem('Требуется PHP 8.4 или новее.', 503);
        if (!extension_loaded('pdo') || !extension_loaded('mbstring') || !function_exists('gzcompress') || !function_exists('gzuncompress') || !in_array('argon2id', password_algos(), true)) throw new Problem('Требуются PDO, mbstring, zlib и поддержка Argon2id в PHP.',503);
        $deployment=is_file(dirname(__DIR__).'/deployment.json')?json_decode(file_get_contents(dirname(__DIR__).'/deployment.json'),true):null;
        $this->data = $data ?? (getenv('NOTENTICA_DATA') ?: ($deployment['root']??dirname(__DIR__)).'/var');
        if (!is_dir($this->data) && !mkdir($this->data, 0700, true)) throw new Problem('Не удалось создать закрытый каталог данных.', 503);
        if (PHP_SAPI !== 'cli') {
            $root = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');
            $private = realpath($this->data);
            if (!$root || !$private || $private === $root || str_starts_with($private, $root.DIRECTORY_SEPARATOR)) {
                throw new Problem('Каталог данных должен находиться вне корня сайта. Корень сайта — папка public.', 503);
            }
        }
    }
    public function locked(string $name, callable $fn): mixed {
        $file = fopen($this->data.'/'.$name.'.lock', 'c');
        if (!$file || !flock($file, LOCK_EX)) throw new Problem('Не удалось заблокировать служебный файл.', 503);
        chmod($this->data.'/'.$name.'.lock', 0600);
        try { return $fn(); } finally { flock($file, LOCK_UN); fclose($file); }
    }
    public function read(string $name): ?array {
        $path = $this->data.'/'.$name.'.json';
        if (!is_file($path)) return null;
        try { $value = json_decode(file_get_contents($path), true, 64, JSON_THROW_ON_ERROR); }
        catch (\Throwable) { throw new Problem('Служебные данные повреждены. Требуется восстановление администратором хостинга.', 503); }
        if (!is_array($value)) throw new Problem('Некорректные служебные данные.', 503);
        return $value;
    }
    public function write(string $name, array $value): void {
        $temp = tempnam($this->data, '.write-');
        if (!$temp) throw new Problem('Не удалось создать служебный файл.', 503);
        try {
            chmod($temp, 0600);
            $bytes = json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            $f = fopen($temp, 'wb');
            try {
                if (fwrite($f, $bytes) !== strlen($bytes) || !fflush($f) || !fsync($f)) throw new Problem('Не удалось сохранить служебные данные.', 503);
            } finally { fclose($f); }
            if (!rename($temp, $this->data.'/'.$name.'.json')) throw new Problem('Не удалось заменить служебные данные.', 503);
        } finally { if (is_file($temp)) unlink($temp); }
    }
    public static function code(): string { return implode('-', str_split(bin2hex(random_bytes(24)), 8)); }
    public static function codeHash(string $code): string { return hash('sha256', trim($code)); }
    public function installation(): array {
        return $this->locked('installation', function () {
            $config = $this->read('config');
            $state = $this->read('installation');
            if ($config) {
                if (!$state || ($state['instance'] ?? null) !== ($config['instance'] ?? null)) throw new Problem('Конфигурация и состояние установки не совпадают.', 503);
                return ['installed'=>true];
            }
            if ($state && $state['phase'] !== 'new') throw new Problem('Установка уже начата или конфигурация утрачена. Повторная настройка заблокирована; восстановите конфигурацию из копии.', 503);
            if (!$state) {
                // Generate once under an exclusive lock. The code is never returned over HTTP.
                $code = self::code();
                $this->write('installation', ['phase'=>'new','instance'=>bin2hex(random_bytes(16)), 'code'=>$code]);
            }
            return ['installed'=>false];
        });
    }
    public function throttle(string $action, string $address): void {
        // Bound by action, not arbitrary supplied usernames; memory/disk use stays bounded.
        $this->locked('rate', function () use ($action, $address) {
            $state = $this->read('rate') ?? [];
            $now = time();
            $state = array_filter($state, fn($v)=>$v['until']>$now);
            $key = $action.':'.hash('sha256', $address);
            $bucket = $state[$key] ?? ['count'=>0,'until'=>$now+300];
            if ($bucket['count'] >= 10) throw new Problem('Слишком много попыток. Повторите через пять минут.', 429);
            if (count($state)>4096) throw new Problem('Слишком много запросов. Повторите позже.', 429);
            $bucket['count']++; $state[$key]=$bucket; $this->write('rate', $state);
        });
    }
    public function clearThrottle(string $action, string $address): void {
        $this->locked('rate', function () use ($action, $address) {
            $state = $this->read('rate') ?? [];
            $key = $action.':'.hash('sha256', $address);
            if (!isset($state[$key])) return;
            unset($state[$key]);
            $this->write('rate', $state);
        });
    }
    public static function password(string $value): string {
        if (!mb_check_encoding($value,'UTF-8') || mb_strlen($value,'UTF-8')<12 || strlen($value)>1024) throw new Problem('Пароль должен содержать не менее 12 символов и занимать не более 1024 байт.');
        return password_hash($value, PASSWORD_ARGON2ID);
    }
}
