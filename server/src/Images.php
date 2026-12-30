<?php
declare(strict_types=1);
namespace Notentica;
final class Images {
    public static function load(string $url):array{
        if(!preg_match('~\Ahttps://([a-z0-9.-]+)(/[^\x00-\x20\\\\]*)?\z~iD',$url,$match)||
           !filter_var($match[1],FILTER_VALIDATE_DOMAIN,FILTER_FLAG_HOSTNAME)||
           !preg_match('/\.[a-z]{2,63}$/iD',$match[1]))throw new Problem('Нужна прямая HTTPS-ссылка на изображение.');
        if(!function_exists('curl_init'))throw new Problem('На сервере нужен PHP curl.');
        $host=strtolower($match[1]);$addresses=gethostbynamel($host);
        if(!$addresses)throw new Problem('Сервер изображения недоступен.');
        foreach($addresses as $address)if(!filter_var($address,FILTER_VALIDATE_IP,FILTER_FLAG_IPV4|FILTER_FLAG_GLOBAL_RANGE))throw new Problem('Только публичные адреса.');
        $data='';$c=curl_init('https://'.$host.($match[2]??'/'));
        curl_setopt_array($c,[CURLOPT_PROXY=>'',CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_RESOLVE=>[$host.':443:'.$addresses[0]],CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,
            CURLOPT_TIMEOUT=>15,CURLOPT_CONNECTTIMEOUT=>5,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_SSL_VERIFYPEER=>true,
            CURLOPT_WRITEFUNCTION=>function($c,$chunk)use(&$data){
                if(strlen($data)+strlen($chunk)>8388608)return 0;
                $data.=$chunk;return strlen($chunk);
            }]);
        if(!curl_exec($c)||curl_getinfo($c,CURLINFO_RESPONSE_CODE)!==200)throw new Problem('Нужна прямая ссылка без перенаправлений, до 8 МиБ.');
        return self::raster($data,$url);
    }
    public static function raster(string $data,string $url):array{
        if(strlen($data)>8388608)throw new Problem('Изображение больше 8 МиБ.');
        $info=@getimagesizefromstring($data);
        if(!$info||!in_array($info['mime'],['image/png','image/jpeg','image/webp','image/gif'],true)||$info[0]*$info[1]>20000000)throw new Problem('Нужен PNG, JPEG, GIF или WebP до 20 мегапикселей.');
        return ['data_url'=>'data:'.$info['mime'].';base64,'.base64_encode($data),'bytes'=>strlen($data),'final_url'=>$url];
    }
}
